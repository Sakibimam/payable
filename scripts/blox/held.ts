// pnpm blox:held [--token-out WETH|USDC|ETH] [--amount 25] [--again]
// AGENT requests a payment above the instant cap; it waits in the Bloxchain time lock. OWNER approves it by
// meta-transaction (BROADCASTER submits), PayRouter.payHeld converts on Uniswap v4 and pays the payee.
// Polls each step to its terminal state and asserts Paid(held=true) plus the payee's balance delta.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { erc20Abi, formatUnits, namehash, parseUnits, zeroHash, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { LIMITS, SEPOLIA, SLIPPAGE_BPS, ZERO_ADDRESS } from '../../lib/config'
import type { PayParams } from '../../lib/abi/payRouter'
import { TX_STATUS, accountAbi } from '../../lib/blox/governance'
import { REPO_ROOT, decideHeld, publicClient, requestHeld } from '../../lib/blox/ops'
import { ctxOf, loadState, recordTx } from './state'

const QUOTER_ABI = [
  {
    type: 'function',
    name: 'quoteExactInputSingle',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'params', type: 'tuple', components: [
      { name: 'poolKey', type: 'tuple', components: [
        { name: 'currency0', type: 'address' },
        { name: 'currency1', type: 'address' },
        { name: 'fee', type: 'uint24' },
        { name: 'tickSpacing', type: 'int24' },
        { name: 'hooks', type: 'address' },
      ] },
      { name: 'zeroForOne', type: 'bool' },
      { name: 'exactAmount', type: 'uint128' },
      { name: 'hookData', type: 'bytes' },
    ] }],
    outputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }],
  },
] as const

const arg = (k: string) => {
  const i = process.argv.indexOf(k)
  return i > 0 ? process.argv[i + 1] : undefined
}
const symbol = (arg('--token-out') ?? 'WETH') as keyof typeof SEPOLIA.tokens
const token = SEPOLIA.tokens[symbol]
if (!token) throw new Error(`unknown --token-out ${symbol}`)
const amountIn = parseUnits(arg('--amount') ?? '25', 6)
const log = (...a: unknown[]) => console.log('[blox:held]', ...a)

const state = loadState()
const ctx = ctxOf(state)
const pc = publicClient()
if (state.txs.heldApprove && !process.argv.includes('--again')) {
  log('already done:', state.txs.heldRequest?.hash, state.txs.heldApprove.hash, '(pass --again for another)')
  process.exit(0)
}
if (amountIn <= LIMITS.cap || amountIn > LIMITS.heldMax) throw new Error(`held amount must be in (cap, heldMax] = (${LIMITS.cap}, ${LIMITS.heldMax}]`)

// Payee: the ENS module's registered payee (name and address), else PAYEE_ENS_NAME / PAYEE key from .env.
const ensFile = resolve(REPO_ROOT, 'deployments/ens.sepolia.json')
const ens = existsSync(ensFile) ? JSON.parse(readFileSync(ensFile, 'utf8')) : {}
const payeeName: string | undefined = ens.payeeName || process.env.PAYEE_ENS_NAME || undefined
const payee = (ens.payeeAddress || privateKeyToAccount(process.env.PAYEE_PRIVATE_KEY as Hex).address) as Address
const node = payeeName ? namehash(payeeName) : zeroHash
log('payee', payeeName ?? '(no ENS name)', payee, 'receives', symbol, 'for', formatUnits(amountIn, 6), 'USDC')

// Live quote for minAmountOut on the same pool PayRouter will use.
const pool = { fee: 3000, tickSpacing: 60, hooks: ZERO_ADDRESS as Address }
let minAmountOut = amountIn
if (token.address !== SEPOLIA.tokens.USDC.address) {
  const usdc = SEPOLIA.tokens.USDC.address
  const zeroForOne = usdc.toLowerCase() < token.address.toLowerCase()
  const poolKey = { currency0: zeroForOne ? usdc : token.address, currency1: zeroForOne ? token.address : usdc, ...pool }
  const { result } = await pc.simulateContract({
    address: SEPOLIA.v4Quoter,
    abi: QUOTER_ABI,
    functionName: 'quoteExactInputSingle',
    args: [{ poolKey, zeroForOne, exactAmount: amountIn, hookData: '0x' }],
  })
  minAmountOut = (result[0] * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n
  log('quote', formatUnits(result[0], token.decimals), symbol, 'min', formatUnits(minAmountOut, token.decimals))
}
const p: PayParams = { node, recipient: payee, tokenOut: token.address, ...pool, amountIn, minAmountOut }

const balance = (blockNumber?: bigint) =>
  token.address === ZERO_ADDRESS
    ? pc.getBalance({ address: payee, blockNumber })
    : pc.readContract({ address: token.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee], blockNumber })
const record = async (id: bigint) =>
  (await pc.readContract({ address: ctx.account, abi: accountAbi, functionName: 'getTransaction', args: [id], account: state.owner })) as any

// A new run keeps the earlier pair under *Setup keys so the ledger audit still knows them as setup payments.
if (state.txs.heldApprove && !state.txs.heldApproveSetup) {
  state.txs.heldRequestSetup = state.txs.heldRequest
  state.txs.heldApproveSetup = state.txs.heldApprove
}

// 1. Request: AGENT -> executeWithTimeLock(PayRouter.payHeld). Must be PENDING with a future release time.
const req = await requestHeld(ctx, p)
recordTx(state, 'heldRequest', req, 'blox:held')
const pending = await record(req.bloxTxId)
const now = Number((await pc.getBlock()).timestamp)
if (TX_STATUS[Number(pending.status)] !== 'PENDING') throw new Error(`Bloxchain tx ${req.bloxTxId} is ${TX_STATUS[Number(pending.status)]}, expected PENDING`)
if (Number(pending.releaseTime) <= now) throw new Error('held payment has no time lock ahead of it')
log(`Bloxchain tx ${req.bloxTxId} PENDING, time lock releases ${new Date(Number(pending.releaseTime) * 1000).toISOString()}`)

// 2. Approve: OWNER signs SIGN_META_APPROVE, BROADCASTER submits; executes before release time.
const before = await balance()
const appr = await decideHeld(ctx, req.bloxTxId, 'approve')
recordTx(state, 'heldApprove', appr, 'blox:held')
const done = await record(req.bloxTxId)
if (TX_STATUS[Number(done.status)] !== 'COMPLETED') throw new Error(`Bloxchain tx ${req.bloxTxId} ended ${TX_STATUS[Number(done.status)]}`)
const paid = appr.paid!
if (!paid.held || paid.recipient.toLowerCase() !== payee.toLowerCase() || paid.amountIn !== amountIn || paid.node !== node) {
  throw new Error('Paid event does not match the held request')
}
const delta = (await balance(BigInt(appr.block))) - before
if (delta !== paid.amountOut || delta < minAmountOut) throw new Error(`payee balance moved ${delta}, Paid says ${paid.amountOut}, min ${minAmountOut}`)
log(`Paid(held=true): ${formatUnits(paid.amountIn, 6)} USDC -> ${formatUnits(paid.amountOut, token.decimals)} ${symbol} at ${payee}; balance delta matches`)
