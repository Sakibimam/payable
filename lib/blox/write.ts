import type { Hex } from 'viem'
import type { PayParams } from '../abi/payRouter'
import { loadPayer } from './read'
import { decideHeld, payInstant as pay, relayDecision, requestHeld as request, type Ctx } from './ops'

// Node-only writes for the governed payer account. Keys come from the gitignored .env; every call
// waits for the receipt and throws unless the governed transaction reached the expected state.

const ctx = (): Ctx => {
  const d = loadPayer()
  return { account: d.account, router: d.payRouter }
}
const ref = (s: { txHash: Hex; block: number }) => ({ txHash: s.txHash, block: s.block })

/** AGENT signs, BROADCASTER submits; PayRouter.pay runs at once (amountIn <= cap). Requires Paid in the receipt. */
export async function payInstant(p: PayParams): Promise<{ txHash: Hex; block: number }> {
  return ref(await pay(ctx(), p))
}

/** AGENT requests PayRouter.payHeld through the account's time lock; the request is PENDING on return. */
export async function requestHeld(p: PayParams): Promise<{ txHash: Hex; block: number; bloxTxId: bigint }> {
  const s = await request(ctx(), p)
  return { ...ref(s), bloxTxId: s.bloxTxId }
}

/** OWNER (key in .env) approves by meta-transaction; requires Paid(held=true) in the receipt. */
export async function approveHeld(id: bigint): Promise<{ txHash: Hex; block: number }> {
  return ref(await decideHeld(ctx(), id, 'approve'))
}

/** OWNER (key in .env) cancels by meta-transaction; requires the record to end CANCELLED. */
export async function cancelHeld(id: bigint): Promise<{ txHash: Hex; block: number }> {
  return ref(await decideHeld(ctx(), id, 'cancel'))
}

/** BROADCASTER submits a decision the OWNER signed elsewhere (typed data from buildOwnerDecision). */
export async function relayOwnerDecision(typedData: any, signature: Hex): Promise<{ txHash: Hex; block: number }> {
  return ref(await relayDecision(ctx(), typedData, signature))
}
