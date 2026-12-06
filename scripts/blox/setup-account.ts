// pnpm blox:setup
// Mints the Bloxchain payer account (official BasicFactory), deploys PayRouter, registers and whitelists
// PayRouter as the only spend target, grants the AGENT role, approves the router for USDC and funds the
// account with USDC bought on Uniswap v4 with OWNER testnet ETH. Idempotent: every step checks chain
// state first and resumes from the state file.
// Live run (default) writes deployments/payer.sepolia.json. Fork rehearsal: BLOX_RPC_URL=<anvil> and
// BLOX_STATE_FILE=<path outside deployments/>.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { encodeAbiParameters, erc20Abi, formatEther, formatUnits, maxUint256, parseEther, type Address, type Hex } from 'viem'
import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' }
import { BasicFactory, basicFactorySendGasLimit, getOfficialBasicMint, resolveOfficialNetwork } from '@bloxchain/sdk'
import { LIMITS, SEPOLIA, ZERO_ADDRESS, type PayerDeployment } from '../../lib/config'
import { payRouterAbi } from '../../lib/abi/payRouter'
import {
  AGENT_ROLE_NAME,
  APPROVE_SIGNATURE,
  EXEC,
  HANDLER,
  OPERATION,
  PAY_HELD_SIGNATURE,
  PAY_SIGNATURE,
  ROLE,
  TxAction as A,
  accountAbi,
  encodeBatch,
  guardAction,
  opType,
  roleAction,
} from '../../lib/blox/governance'
import { REPO_ROOT, isLive, metaRequestAndApprove, publicClient, send, signer, walletClient } from '../../lib/blox/ops'
import { hasState, loadState, recordTx, saveState, statePath as getStatePath } from './state'

const POOL_KEY = [
  { name: 'currency0', type: 'address' },
  { name: 'currency1', type: 'address' },
  { name: 'fee', type: 'uint24' },
  { name: 'tickSpacing', type: 'int24' },
  { name: 'hooks', type: 'address' },
] as const
const UR_ABI = [
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'payable',
    inputs: [{ name: 'commands', type: 'bytes' }, { name: 'inputs', type: 'bytes[]' }, { name: 'deadline', type: 'uint256' }],
    outputs: [],
  },
] as const

const TIME_LOCK_SEC = 86_400 // BasicAccount minimum (1 day); held payments wait this long unless the owner approves by meta-tx
const FUND_USDC = 60_000_000n
const FUND_MIN = 55_000_000n
const MAX_FUND_ETH = parseEther('0.01')
const USDC = SEPOLIA.tokens.USDC.address
const lc = (a: string) => a.toLowerCase()
const log = (...a: unknown[]) => console.log('[blox:setup]', ...a)

const statePath = getStatePath()

const pc = publicClient()
const chainId = await pc.getChainId()
if (chainId !== SEPOLIA.chainId) throw new Error(`RPC is chain ${chainId}, expected Sepolia`)

const owner = signer('OWNER').address
const broadcaster = signer('BROADCASTER').address
const agent = signer('AGENT').address
const recovery = (process.env.RECOVERY_ADDRESS || owner) as Address

const state: PayerDeployment = hasState()
  ? loadState()
  : {
      chainId: SEPOLIA.chainId,
      account: ZERO_ADDRESS,
      payRouter: ZERO_ADDRESS,
      owner,
      broadcaster,
      agent,
      recovery,
      timeLockPeriodSec: TIME_LOCK_SEC,
      cap: LIMITS.cap.toString(),
      heldMax: LIMITS.heldMax.toString(),
      dailyCap: LIMITS.dailyCap.toString(),
      txs: {},
    }
if (lc(state.owner) !== lc(owner) || lc(state.agent) !== lc(agent) || lc(state.broadcaster) !== lc(broadcaster)) {
  throw new Error(`${statePath} was written for other keys; refusing to mix deployments`)
}
const save = () => saveState(state)
const record = (k: string, s: { hash?: Hex; txHash?: Hex; block: number }) => recordTx(state, k, s, 'blox:setup')
const hasCode = async (a: Address) => ((await pc.getCode({ address: a })) ?? '0x').length > 2
const read = (functionName: string, args: unknown[] = []) =>
  pc.readContract({ address: state.account, abi: accountAbi, functionName, args, account: owner } as any) as Promise<any>

log('network', isLive() ? 'Sepolia (live)' : `fork ${process.env.BLOX_RPC_URL}`, 'state', statePath)
log('owner', owner, 'broadcaster', broadcaster, 'agent', agent, 'recovery', recovery)

// 1. Mint the governed account through the official BasicFactory.
{
  const network = resolveOfficialNetwork(official as any, SEPOLIA.chainId)
  const { factory } = getOfficialBasicMint(network)
  if (lc(factory) !== lc(SEPOLIA.bloxchain.basicFactory)) throw new Error(`official factory ${factory} != config`)
  const f = new BasicFactory(pc as any, walletClient('OWNER') as any, factory, SEPOLIA.chain, basicFactorySendGasLimit(network))
  const predicted = await f.predictClone({ deployer: owner, initialOwner: owner, index: 0n })
  if (!(await hasCode(predicted))) {
    log('minting BasicAccount at', predicted)
    const res = await f.cloneBloxDeterministic(
      { initialOwner: owner, broadcaster, recovery, timeLockPeriodSec: BigInt(TIME_LOCK_SEC), index: 0n },
      { from: owner },
    )
    const r = await pc.waitForTransactionReceipt({ hash: res.hash })
    if (r.status !== 'success') throw new Error(`mint reverted ${res.hash}`)
    state.account = predicted
    record('mint', { hash: res.hash, block: Number(r.blockNumber) })
  } else if (!state.txs.mint) {
    throw new Error(`account ${predicted} already exists but ${statePath} has no mint tx; restore the state file`)
  }
  state.account = predicted
  save()
  if (!(await hasCode(state.account))) throw new Error('account has no code after mint')
  if (lc(await read('owner')) !== lc(owner)) throw new Error('account owner mismatch')
  if (!(await read('getBroadcasters')).map(lc).includes(lc(broadcaster))) throw new Error('broadcaster not set')
  log('account', state.account, 'timelock', Number(await read('getTimeLockPeriodSec')), 's')
}

// 2. PayRouter bound to this account, Sepolia USDC, cap, heldMax and dailyCap. A router deployed with other
//    limits (or before dailyCap existed) is retired: steps 3 and 5 take its whitelist entries and allowance away.
{
  const ok = async (r: Address) =>
    (await hasCode(r)) &&
    lc((await pc.readContract({ address: r, abi: payRouterAbi, functionName: 'account' })) as string) === lc(state.account) &&
    (await pc.readContract({ address: r, abi: payRouterAbi, functionName: 'dailyCap' }).catch(() => -1n)) === LIMITS.dailyCap
  if (state.payRouter === ZERO_ADDRESS || !(await ok(state.payRouter))) {
    if (state.payRouter !== ZERO_ADDRESS) {
      state.previousRouters = [...new Set([...(state.previousRouters ?? []), state.payRouter])]
      log('retiring PayRouter', state.payRouter)
    }
    const artifact = resolve(REPO_ROOT, 'contracts/out/PayRouter.sol/PayRouter.json')
    if (!existsSync(artifact)) throw new Error('run forge build --root contracts first')
    const bytecode = JSON.parse(readFileSync(artifact, 'utf8')).bytecode.object as Hex
    const hash = await walletClient('OWNER').deployContract({
      abi: payRouterAbi,
      bytecode,
      args: [SEPOLIA.poolManager, state.account, USDC, LIMITS.cap, LIMITS.heldMax, LIMITS.dailyCap],
    })
    const r = await pc.waitForTransactionReceipt({ hash })
    if (r.status !== 'success' || !r.contractAddress) throw new Error(`PayRouter deploy failed ${hash}`)
    state.payRouter = r.contractAddress
    if (state.txs.deployPayRouter) state.txs.deployPayRouterRetired = state.txs.deployPayRouter
    record('deployPayRouter', { hash, block: Number(r.blockNumber) })
  }
  const g = (functionName: any) => pc.readContract({ address: state.payRouter, abi: payRouterAbi, functionName }) as Promise<any>
  const [pm, acct, tin, cap, held, daily] = await Promise.all([g('poolManager'), g('account'), g('tokenIn'), g('cap'), g('heldMax'), g('dailyCap')])
  if (lc(pm) !== lc(SEPOLIA.poolManager) || lc(acct) !== lc(state.account) || lc(tin) !== lc(USDC) || cap !== LIMITS.cap || held !== LIMITS.heldMax || daily !== LIMITS.dailyCap) {
    throw new Error('PayRouter immutables do not match config')
  }
  state.dailyCap = LIMITS.dailyCap.toString()
  save()
  log('payRouter', state.payRouter)
}

// 3. Guard config: register pay / payHeld / approve as governed functions and whitelist their only targets.
//    transfer(address,uint256) stays registered (Bloxchain default) with an empty whitelist.
{
  const supported = ((await read('getSupportedFunctions')) as Hex[]).map(lc)
  const targets = async (s: Hex) => ((await read('getFunctionWhitelistTargets', [s])) as Address[]).map(lc)
  const actions = []
  if (!supported.includes(EXEC.pay)) actions.push(guardAction.register(PAY_SIGNATURE, OPERATION.pay, [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE]))
  if (!supported.includes(EXEC.payHeld))
    actions.push(
      guardAction.register(PAY_HELD_SIGNATURE, OPERATION.payHeld, [
        A.EXECUTE_TIME_DELAY_REQUEST,
        A.EXECUTE_TIME_DELAY_APPROVE,
        A.EXECUTE_TIME_DELAY_CANCEL,
        A.SIGN_META_APPROVE,
        A.SIGN_META_CANCEL,
        A.EXECUTE_META_APPROVE,
        A.EXECUTE_META_CANCEL,
      ]),
    )
  if (!supported.includes(EXEC.approve)) actions.push(guardAction.register(APPROVE_SIGNATURE, OPERATION.approve, [A.SIGN_META_REQUEST_AND_APPROVE, A.EXECUTE_META_REQUEST_AND_APPROVE]))
  if (!(supported.includes(EXEC.pay) && (await targets(EXEC.pay)).includes(lc(state.payRouter)))) actions.push(guardAction.whitelist(EXEC.pay, state.payRouter))
  if (!(supported.includes(EXEC.payHeld) && (await targets(EXEC.payHeld)).includes(lc(state.payRouter)))) actions.push(guardAction.whitelist(EXEC.payHeld, state.payRouter))
  if (!(supported.includes(EXEC.approve) && (await targets(EXEC.approve)).includes(lc(USDC)))) actions.push(guardAction.whitelist(EXEC.approve, USDC))
  for (const s of [EXEC.pay, EXEC.payHeld]) {
    if (!supported.includes(s)) continue
    for (const t of await targets(s)) if (t !== lc(state.payRouter)) actions.push(guardAction.unwhitelist(s, t as Address))
  }
  if (actions.length) {
    log('guard config batch:', actions.length, 'actions')
    const s = await metaRequestAndApprove(state.account, {
      by: 'OWNER',
      handler: 'guardConfigBatchRequestAndApprove',
      target: state.account,
      selector: HANDLER.executeGuardConfigBatch,
      params: encodeBatch(actions),
      gasLimit: 12_000_000n, // registering schemas writes many fresh slots; priced high on Sepolia
      operationType: opType(OPERATION.guardConfigBatch),
    })
    record(state.txs.whitelist ? 'rewhitelist' : 'whitelist', s)
  }
  for (const [s, t] of [[EXEC.pay, state.payRouter], [EXEC.payHeld, state.payRouter], [EXEC.approve, USDC]] as const) {
    if (JSON.stringify(await targets(s)) !== JSON.stringify([lc(t)])) throw new Error(`${s} must whitelist exactly ${t}`)
  }
  if ((await targets(EXEC.transfer)).length !== 0) throw new Error('transfer(address,uint256) has whitelisted targets; it must stay empty')
  log('whitelist: pay/payHeld -> PayRouter, approve -> USDC, transfer -> none')
}

// 4. Roles: AGENT may sign instant pay (BROADCASTER submits) and may only REQUEST payHeld; OWNER decides held
//    payments; BROADCASTER may submit those meta-transactions. AGENT may also request a raw USDC transfer,
//    which the empty transfer whitelist rejects on-chain (the demo of a blocked direct transfer).
{
  // hasRole reverts ResourceNotFound for a role that does not exist yet.
  const agentHasRole = async () =>
    ((await read('getSupportedRoles')) as Hex[]).map(lc).includes(lc(ROLE.agent)) && ((await read('hasRole', [ROLE.agent, agent])) as boolean)
  if (!(await agentHasRole())) {
    const ag = ROLE.agent
    const actions = [
      roleAction.createRole(AGENT_ROLE_NAME, 1n),
      roleAction.addWallet(ag, agent),
      roleAction.addFunction(ag, EXEC.pay, [A.SIGN_META_REQUEST_AND_APPROVE]),
      roleAction.addFunction(ag, HANDLER.requestAndApproveExecution, [A.SIGN_META_REQUEST_AND_APPROVE]),
      roleAction.addFunction(ag, EXEC.payHeld, [A.EXECUTE_TIME_DELAY_REQUEST]),
      roleAction.addFunction(ag, HANDLER.executeWithTimeLock, [A.EXECUTE_TIME_DELAY_REQUEST]),
      roleAction.addFunction(ag, EXEC.transfer, [A.EXECUTE_TIME_DELAY_REQUEST]),
      roleAction.addFunction(ROLE.broadcaster, EXEC.pay, [A.EXECUTE_META_REQUEST_AND_APPROVE]),
      roleAction.addFunction(ROLE.broadcaster, EXEC.payHeld, [A.EXECUTE_META_APPROVE, A.EXECUTE_META_CANCEL]),
      roleAction.addFunction(ROLE.broadcaster, EXEC.approve, [A.EXECUTE_META_REQUEST_AND_APPROVE]),
      roleAction.addFunction(ROLE.owner, EXEC.payHeld, [A.EXECUTE_TIME_DELAY_APPROVE, A.EXECUTE_TIME_DELAY_CANCEL, A.SIGN_META_APPROVE, A.SIGN_META_CANCEL]),
      roleAction.addFunction(ROLE.owner, EXEC.approve, [A.SIGN_META_REQUEST_AND_APPROVE]),
    ]
    log('role config batch:', actions.length, 'actions')
    const s = await metaRequestAndApprove(state.account, {
      by: 'OWNER',
      handler: 'roleConfigBatchRequestAndApprove',
      target: state.account,
      selector: HANDLER.executeRoleConfigBatch,
      params: encodeBatch(actions),
      gasLimit: 12_000_000n, // registering schemas writes many fresh slots; priced high on Sepolia
      operationType: opType(OPERATION.roleConfigBatch),
    })
    record('roles', s)
  }
  if (!(await agentHasRole())) throw new Error('agent role missing')
  log('roles: AGENT', agent, 'holds', AGENT_ROLE_NAME)
}

// 5. The account approves PayRouter to pull USDC (OWNER-signed governed call; USDC is the only approve target).
{
  const allowance = () => pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [state.account, state.payRouter] })
  if ((await allowance()) < maxUint256 / 2n) {
    const s = await metaRequestAndApprove(state.account, {
      by: 'OWNER',
      handler: 'requestAndApproveExecution',
      target: USDC,
      selector: EXEC.approve,
      params: encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [state.payRouter, maxUint256]),
      gasLimit: 500_000n,
      operationType: opType(OPERATION.approve),
    })
    record('approveRouter', s)
  }
  if ((await allowance()) < maxUint256 / 2n) throw new Error('PayRouter USDC allowance not set')
  log('approve: account -> PayRouter USDC allowance max')
  for (const old of state.previousRouters ?? []) {
    const left = () => pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [state.account, old] })
    if ((await left()) === 0n) continue
    const s = await metaRequestAndApprove(state.account, {
      by: 'OWNER',
      handler: 'requestAndApproveExecution',
      target: USDC,
      selector: EXEC.approve,
      params: encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [old, 0n]),
      gasLimit: 500_000n,
      operationType: opType(OPERATION.approve),
    })
    record('revokeOldRouter', s)
    if ((await left()) !== 0n) throw new Error(`retired router ${old} still has a USDC allowance`)
    log('approve: retired router', old, 'allowance 0')
  }
}

// 6. Fund the account: OWNER swaps Sepolia ETH for USDC on the v4 ETH/USDC pool, USDC delivered to the account.
{
  const bal = () => pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [state.account] })
  // Funding runs once; pass --refund to top the account up again after payments drained it.
  if (!state.txs.fund || (process.argv.includes('--refund') && (await bal()) < FUND_MIN)) {
    const key = { currency0: ZERO_ADDRESS as Address, currency1: USDC, fee: 3000, tickSpacing: 60, hooks: ZERO_ADDRESS as Address }
    const quoterAbi = [
      {
        type: 'function',
        name: 'quoteExactOutputSingle',
        stateMutability: 'nonpayable',
        inputs: [{ name: 'params', type: 'tuple', components: [
          { name: 'poolKey', type: 'tuple', components: POOL_KEY },
          { name: 'zeroForOne', type: 'bool' },
          { name: 'exactAmount', type: 'uint128' },
          { name: 'hookData', type: 'bytes' },
        ] }],
        outputs: [{ name: 'amountIn', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }],
      },
    ] as const
    const { result } = await pc.simulateContract({
      address: SEPOLIA.v4Quoter,
      abi: quoterAbi,
      functionName: 'quoteExactOutputSingle',
      args: [{ poolKey: key, zeroForOne: true, exactAmount: FUND_USDC, hookData: '0x' }],
    })
    const ethIn = (result[0] * 102n) / 100n
    log('quote:', formatUnits(FUND_USDC, 6), 'USDC costs', formatEther(result[0]), 'ETH; sending', formatEther(ethIn))
    if (ethIn > MAX_FUND_ETH) throw new Error(`funding would cost ${formatEther(ethIn)} ETH, above the 0.01 ETH limit`)

    const swapParams = encodeAbiParameters(
      [{ type: 'tuple', components: [
        { name: 'poolKey', type: 'tuple', components: POOL_KEY },
        { name: 'zeroForOne', type: 'bool' },
        { name: 'amountIn', type: 'uint128' },
        { name: 'amountOutMinimum', type: 'uint128' },
        { name: 'hookData', type: 'bytes' },
      ] }],
      [{ poolKey: key, zeroForOne: true, amountIn: ethIn, amountOutMinimum: FUND_USDC, hookData: '0x' }],
    )
    const settleAll = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [ZERO_ADDRESS, ethIn])
    const take = encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'uint256' }], [USDC, state.account, 0n]) // 0 = whole open delta
    // v4-periphery Actions: SWAP_EXACT_IN_SINGLE 0x06, SETTLE_ALL 0x0c, TAKE 0x0e. UR command V4_SWAP 0x10.
    const v4Input = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], ['0x060c0e', [swapParams, settleAll, take]])
    const before = await bal()
    const s = await send('OWNER', {
      address: SEPOLIA.universalRouter,
      abi: UR_ABI,
      functionName: 'execute',
      args: ['0x10', [v4Input], BigInt(Math.floor(Date.now() / 1000) + 600)],
      value: ethIn,
    })
    const got = (await bal()) - before
    if (got < FUND_USDC) throw new Error(`account received ${got} USDC base units, expected >= ${FUND_USDC}`)
    record('fund', s)
  }
  log('fund: account holds', formatUnits(await bal(), 6), 'USDC')
}

save()
log('done ->', statePath)
