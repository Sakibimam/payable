// pnpm blox:over-budget
// AGENT signs an instant PayRouter.pay that is within the 5 USDC per-payment cap but above what is left of the
// day's instant budget (PayRouter.dailyCap). The account runs it, PayRouter reverts OverDailyLimit, and EngineBlox
// records the governed transaction FAILED: no USDC leaves the account. The call is replayed at the previous block
// from the account to show the revert reason.
import { encodeFunctionData, erc20Abi, formatUnits, namehash, type Address } from 'viem'
import { LIMITS, SEPOLIA } from '../../lib/config'
import { payRouterAbi, type PayParams } from '../../lib/abi/payRouter'
import { EXEC, OPERATION, PAY_GAS_LIMIT, encodePayParams, opType } from '../../lib/blox/governance'
import { explainRevert, metaRequestAndApprove, publicClient } from '../../lib/blox/ops'
import { loadState, recordTx } from './state'
import ens from '../../deployments/ens.sepolia.json' with { type: 'json' }

const log = (...a: unknown[]) => console.log('[blox:over-budget]', ...a)
const s = loadState()
const pc = publicClient()
const USDC = SEPOLIA.tokens.USDC.address
const remaining = await pc.readContract({ address: s.payRouter, abi: payRouterAbi, functionName: 'remainingToday' })
const amountIn = remaining + 1n
if (amountIn > LIMITS.cap) throw new Error(`${formatUnits(remaining, 6)} USDC left today: spend below ${formatUnits(LIMITS.cap, 6)} first so an under-cap payment can exceed it`)
log('left today', formatUnits(remaining, 6), 'USDC; agent asks to pay', formatUnits(amountIn, 6))

const p: PayParams = { node: namehash(ens.payeeName), recipient: ens.payeeAddress as Address, tokenOut: USDC, fee: 0, tickSpacing: 0, hooks: '0x0000000000000000000000000000000000000000', amountIn, minAmountOut: amountIn }
const bal = (blockNumber?: bigint) => pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [s.account], blockNumber })
const before = await bal()
const sent = await metaRequestAndApprove(s.account, {
  by: 'AGENT', handler: 'requestAndApproveExecution', target: s.payRouter, selector: EXEC.pay,
  params: encodePayParams(p), gasLimit: PAY_GAS_LIMIT, operationType: opType(OPERATION.pay),
}, 'FAILED')
if ((await bal(BigInt(sent.block))) !== before) throw new Error('account USDC moved')
recordTx(s, 'overBudget', sent, 'blox:over-budget')

let reason = ''
try {
  await pc.call({ account: s.account, to: s.payRouter, data: encodeFunctionData({ abi: payRouterAbi, functionName: 'pay', args: [p] }), blockNumber: BigInt(sent.block - 1) })
} catch (e) { reason = explainRevert(e) }
if (!reason.startsWith('OverDailyLimit')) throw new Error('replay did not revert OverDailyLimit: ' + (reason || 'success'))
log(`Bloxchain #${sent.bloxTxId} FAILED, account USDC unchanged; PayRouter.pay replayed at block ${sent.block - 1}: ${reason}`)
