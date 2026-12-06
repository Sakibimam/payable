// pnpm blox:verify
// Prints the governed payer account's on-chain state and exits non-zero if any invariant fails.
import { erc20Abi, formatUnits, maxUint256, type Address, type Hex } from 'viem'
import { LIMITS, SEPOLIA } from '../../lib/config'
import { payRouterAbi } from '../../lib/abi/payRouter'
import { EXEC, HANDLER, ROLE, TX_STATUS, TxAction, accountAbi, decodePayParams } from '../../lib/blox/governance'
import { isLive, publicClient } from '../../lib/blox/ops'
import { loadState } from './state'

const s = loadState()
const pc = publicClient()
const lc = (a: string) => a.toLowerCase()
const USDC = SEPOLIA.tokens.USDC.address
const read = (functionName: string, args: unknown[] = []) =>
  pc.readContract({ address: s.account, abi: accountAbi, functionName, args, account: s.owner } as any) as Promise<any>
const router = (functionName: any) => pc.readContract({ address: s.payRouter, abi: payRouterAbi, functionName }) as Promise<any>
const failures: string[] = []
const check = (ok: boolean, what: string) => {
  console.log(ok ? '  ok  ' : '  FAIL', what)
  if (!ok) failures.push(what)
}
const actions = (bitmap: number) => Object.entries(TxAction).filter(([, v]) => bitmap & (1 << v)).map(([k]) => k).join('|')
const name = (sel: string) => Object.entries({ ...EXEC, ...HANDLER }).find(([, v]) => lc(v) === lc(sel))?.[0] ?? sel

console.log(`network: ${isLive() ? 'Sepolia' : 'fork ' + process.env.BLOX_RPC_URL}  block ${await pc.getBlockNumber()}`)
console.log(`account ${s.account}  router ${s.payRouter}`)

console.log('\naccount')
check(((await pc.getCode({ address: s.account })) ?? '0x').length > 2, 'BasicAccount clone has code')
check(lc(await read('owner')) === lc(s.owner), `owner ${s.owner}`)
check((await read('getBroadcasters')).map(lc).includes(lc(s.broadcaster)), `broadcaster ${s.broadcaster}`)
check(lc(await read('getRecovery')) === lc(s.recovery), `recovery ${s.recovery}`)
const tl = Number(await read('getTimeLockPeriodSec'))
check(tl === s.timeLockPeriodSec, `time lock ${tl}s`)

console.log('\nPayRouter')
check(lc(await router('account')) === lc(s.account), 'account() is the governed account')
check(lc(await router('tokenIn')) === lc(USDC), 'tokenIn() is Sepolia USDC')
check(lc(await router('poolManager')) === lc(SEPOLIA.poolManager), 'poolManager() is Uniswap v4 PoolManager')
check((await router('cap')) === LIMITS.cap && String(LIMITS.cap) === s.cap, `cap ${formatUnits(LIMITS.cap, 6)} USDC`)
check((await router('heldMax')) === LIMITS.heldMax && String(LIMITS.heldMax) === s.heldMax, `heldMax ${formatUnits(LIMITS.heldMax, 6)} USDC`)
check((await router('dailyCap')) === LIMITS.dailyCap && String(LIMITS.dailyCap) === s.dailyCap, `dailyCap ${formatUnits(LIMITS.dailyCap, 6)} USDC per day for instant pay, ${formatUnits(await router('remainingToday'), 6)} left today`)

console.log('\nwhitelist (EngineBlox per-selector targets)')
const targets = async (sel: Hex) => ((await read('getFunctionWhitelistTargets', [sel])) as Address[]).map(lc)
check(JSON.stringify(await targets(EXEC.pay)) === JSON.stringify([lc(s.payRouter)]), 'pay -> PayRouter only')
check(JSON.stringify(await targets(EXEC.payHeld)) === JSON.stringify([lc(s.payRouter)]), 'payHeld -> PayRouter only')
check(JSON.stringify(await targets(EXEC.approve)) === JSON.stringify([lc(USDC)]), 'approve -> USDC only')
check((await targets(EXEC.transfer)).length === 0, 'transfer(address,uint256) -> no target')

console.log('\nroles')
check(JSON.stringify((await read('getAuthorizedWallets', [ROLE.agent])).map(lc)) === JSON.stringify([lc(s.agent)]), `PAYABLE_AGENT = [${s.agent}]`)
const perms = (await read('getActiveRolePermissions', [ROLE.agent])) as any[]
for (const p of perms) console.log(`        agent  ${name(p.functionSelector).padEnd(28)} ${actions(Number(p.grantedActionsBitmap))}`)
const agentPay = perms.find((p) => lc(p.functionSelector) === EXEC.pay)
const agentHeld = perms.find((p) => lc(p.functionSelector) === EXEC.payHeld)
check(!!agentPay && Number(agentPay.grantedActionsBitmap) === 1 << TxAction.SIGN_META_REQUEST_AND_APPROVE, 'agent: pay = sign instant meta-tx only')
check(!!agentHeld && Number(agentHeld.grantedActionsBitmap) === 1 << TxAction.EXECUTE_TIME_DELAY_REQUEST, 'agent: payHeld = request only (cannot approve)')
check(!perms.some((p) => lc(p.functionSelector) === EXEC.approve), 'agent: no approve permission')

console.log('\nfunds')
const bal = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [s.account] })
const allowance = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [s.account, s.payRouter] })
console.log(`        account USDC ${formatUnits(bal, 6)}`)
check(allowance > maxUint256 / 2n, 'PayRouter USDC allowance from account (set to max)')
for (const old of s.previousRouters ?? []) {
  const a = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'allowance', args: [s.account, old] })
  check(a === 0n, `retired router ${old}: allowance 0, not whitelisted`)
}

console.log('\ngoverned transactions')
const history = (await read('getTransactionHistory', [1n, 1000n])) as any[]
for (const r of history) {
  const what = lc(r.params.target) === lc(s.account) ? name(r.params.executionSelector) : `${name(r.params.executionSelector)} @ ${r.params.target}`
  const extra = lc(r.params.executionSelector) === EXEC.payHeld || lc(r.params.executionSelector) === EXEC.pay
    ? (() => { const p = decodePayParams(r.params.executionParams); return ` ${formatUnits(p.amountIn, 6)} USDC -> ${p.recipient}` })()
    : ''
  console.log(`        #${r.txId} ${TX_STATUS[Number(r.status)].padEnd(9)} ${what}${extra}`)
}

console.log('\nrecorded txs')
for (const [k, t] of Object.entries(s.txs)) {
  const r = await pc.getTransactionReceipt({ hash: t.hash })
  const want = k === 'rejectDirect' ? 'reverted' : 'success'
  check(r.status === want && Number(r.blockNumber) === t.block, `${k.padEnd(16)} ${r.status.padEnd(8)} ${isLive() ? SEPOLIA.explorer + '/tx/' : ''}${t.hash}`)
}

if (failures.length) {
  console.error(`\n${failures.length} check(s) failed`)
  process.exit(1)
}
console.log('\nall checks passed')
