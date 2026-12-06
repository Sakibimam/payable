import { erc20Abi, parseEventLogs, type Address, type Hex, type PublicClient } from 'viem'
import { payInstant, requestHeld, approveHeld, cancelHeld } from '../blox/write'
import { loadPayer, listHeld } from '../blox/read'
import { payRouterAbi, type PayParams } from '../abi/payRouter'
import { SEPOLIA, ZERO_ADDRESS, type LedgerEntry } from '../config'
import { sepoliaClient, type Plan } from './index'

type NewEntry = Omit<LedgerEntry, 'seq' | 'ts' | 'prevHash' | 'hash'>
export type ExecOpts = { client?: PublicClient; record?: (e: NewEntry) => LedgerEntry; relayUrl?: string }
const ledger = () => import('../ledger/index')
const recorder = async (o: ExecOpts) => o.record ?? (await ledger()).appendEntry

const lc = (a: string) => a.toLowerCase()
export const explorerTx = (h: Hex) => `${SEPOLIA.explorer}/tx/${h}`

export async function balanceOf(client: PublicClient, token: Address, who: Address, blockNumber?: bigint): Promise<bigint> {
  if (lc(token) === lc(ZERO_ADDRESS)) return client.getBalance({ address: who, blockNumber })
  return client.readContract({ address: token, abi: erc20Abi, functionName: 'balanceOf', args: [who], blockNumber })
}

const paramsOf = (p: Plan): PayParams => ({
  node: p.node, recipient: p.recipient, tokenOut: p.tokenOut, fee: p.pool.fee, tickSpacing: p.pool.tickSpacing,
  hooks: p.pool.hooks, amountIn: p.amountIn, minAmountOut: p.minAmountOut,
})

const entryOf = (p: Plan): Omit<NewEntry, 'kind' | 'txHash' | 'block' | 'status' | 'amountOut' | 'bloxTxId'> => ({
  name: p.name, node: p.node, recordRaw: p.recordRaw, recordStatus: p.recordStatus, recipient: p.recipient,
  tokenIn: p.tokenIn, tokenOut: p.tokenOut, amountIn: p.amountIn.toString(), quoteOut: p.quoteOut.toString(),
  minAmountOut: p.minAmountOut.toString(), pool: p.pool,
})

/** Waits for the receipt, requires success and exactly one Paid event from our PayRouter matching the payment, and that the recipient's tokenOut balance rose by at least minAmountOut. */
async function settle(client: PublicClient, txHash: Hex, p: PayParams, before: bigint, held: boolean, router: Address = loadPayer().payRouter) {
  const r = await client.waitForTransactionReceipt({ hash: txHash })
  if (r.status !== 'success') throw new Error('payment reverted: ' + explorerTx(txHash))
  const paid = parseEventLogs({ abi: payRouterAbi, eventName: 'Paid', logs: r.logs.filter(l => lc(l.address) === lc(router)) })
  if (paid.length !== 1) throw new Error(`expected one Paid event from ${router}, got ${paid.length}: ${explorerTx(txHash)}`)
  const a = paid[0].args
  if (lc(a.recipient) !== lc(p.recipient) || lc(a.tokenOut) !== lc(p.tokenOut) || a.amountIn !== p.amountIn || a.node !== p.node || a.held !== held)
    throw new Error('Paid event does not match the payment: ' + explorerTx(txHash))
  if (a.amountOut < p.minAmountOut) throw new Error(`amountOut ${a.amountOut} below minAmountOut ${p.minAmountOut}`)
  const after = await balanceOf(client, p.tokenOut, p.recipient, r.blockNumber)
  if (after - before < p.minAmountOut) throw new Error(`recipient balance rose ${after - before}, below minAmountOut ${p.minAmountOut}`)
  return { block: Number(r.blockNumber), amountOut: a.amountOut }
}

export async function executePlan(plan: Plan, o: ExecOpts = {}): Promise<LedgerEntry> {
  const client = o.client ?? sepoliaClient()
  const record = await recorder(o)
  const base = entryOf(plan)
  if (plan.mode === 'refused')
    return record({ ...base, kind: 'rejected', txHash: null, block: null, status: 'reverted', amountOut: null, bloxTxId: null })
  const p = paramsOf(plan)
  if (plan.mode === 'held') {
    const h = await requestHeld(p)
    const r = await client.waitForTransactionReceipt({ hash: h.txHash })
    if (r.status !== 'success') throw new Error('held request reverted: ' + explorerTx(h.txHash))
    const pending = (await listHeld(client)).find(x => x.bloxTxId === h.bloxTxId)
    if (pending?.status !== 'pending' || lc(pending.params.recipient) !== lc(p.recipient) || pending.params.amountIn !== p.amountIn)
      throw new Error(`Bloxchain tx ${h.bloxTxId} is not a pending hold for this payment`)
    return record({ ...base, kind: 'held-request', txHash: h.txHash, block: Number(r.blockNumber), status: 'held', amountOut: null, bloxTxId: h.bloxTxId.toString() })
  }
  const before = await balanceOf(client, p.tokenOut, p.recipient)
  const { txHash } = await payInstant(p)
  const s = await settle(client, txHash, p, before, false)
  return record({ ...base, kind: 'pay', txHash, block: s.block, status: 'settled', amountOut: s.amountOut.toString(), bloxTxId: null })
}

/** Owner signs locally, the deployed web relay (/api/relay) broadcasts: the same path the browser wallet takes. */
async function relayViaWeb(url: string, bloxTxId: bigint, client: PublicClient): Promise<{ txHash: Hex }> {
  const { buildOwnerDecision } = await import('../blox/read')
  const { signer } = await import('../blox/ops')
  const typed = await buildOwnerDecision(bloxTxId, 'approve', client)
  const signature = await signer('OWNER').signTypedData(typed as any)
  const { toJson } = await import('./index')
  const res = await fetch(url.replace(/\/$/, '') + '/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toJson({ typedData: typed, signature })) })
  const body = (await res.json()) as { txHash?: Hex; error?: string }
  if (!res.ok || !body.txHash) throw new Error(`relay ${res.status}: ${body.error ?? 'no txHash'}`)
  return { txHash: body.txHash }
}

async function requestEntry(bloxTxId: bigint): Promise<LedgerEntry> {
  const e = (await ledger()).readLedger().find(x => x.kind === 'held-request' && x.bloxTxId === bloxTxId.toString())
  if (!e) throw new Error(`held payment ${bloxTxId} has no held-request entry in the ledger`)
  return e
}
export const carry = (e: LedgerEntry) => ({
  name: e.name, node: e.node, recordRaw: e.recordRaw, recordStatus: e.recordStatus, recipient: e.recipient, tokenIn: e.tokenIn,
  tokenOut: e.tokenOut, amountIn: e.amountIn, quoteOut: e.quoteOut, minAmountOut: e.minAmountOut, pool: e.pool, bloxTxId: e.bloxTxId,
})

/** Owner approval of a held payment: the swap runs, Paid(held=true) is checked against the request, then ledgered. */
export async function approveHeldPayment(bloxTxId: bigint, o: ExecOpts = {}): Promise<LedgerEntry> {
  const client = o.client ?? sepoliaClient()
  const req = await requestEntry(bloxTxId)
  const held = (await listHeld(client)).find(x => x.bloxTxId === bloxTxId)
  if (held?.status !== 'pending') throw new Error(`held payment ${bloxTxId} is ${held?.status ?? 'unknown'}, not pending`)
  const before = await balanceOf(client, held.params.tokenOut, held.params.recipient)
  const { txHash } = o.relayUrl ? await relayViaWeb(o.relayUrl, bloxTxId, client) : await approveHeld(bloxTxId)
  const s = await settle(client, txHash, held.params, before, true, held.router)
  return (await recorder(o))({ ...carry(req), kind: 'held-approve', txHash, block: s.block, status: 'approved', amountOut: s.amountOut.toString() })
}

export async function cancelHeldPayment(bloxTxId: bigint, o: ExecOpts = {}): Promise<LedgerEntry> {
  const client = o.client ?? sepoliaClient()
  const req = await requestEntry(bloxTxId)
  const { txHash } = await cancelHeld(bloxTxId)
  const r = await client.waitForTransactionReceipt({ hash: txHash })
  const after = (await listHeld(client)).find(x => x.bloxTxId === bloxTxId)
  if (r.status !== 'success' || after?.status !== 'cancelled') throw new Error(`cancel of ${bloxTxId} did not land: ${explorerTx(txHash)}`)
  return (await recorder(o))({ ...carry(req), kind: 'held-cancel', txHash, block: Number(r.blockNumber), status: 'cancelled', amountOut: null })
}
