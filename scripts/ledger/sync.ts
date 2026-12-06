// pnpm ledger:sync: records owner decisions made outside the CLI (the web page's wallet + /api/relay path).
// For every held payment the account shows approved or cancelled whose held-request is in the ledger but whose
// decision is not, it finds the deciding transaction from the account's TransactionEvent log, checks the receipt
// (and, for an approval, the Paid(held=true) event against the request) and appends the decision entry.
import { createPublicClient, http, parseEventLogs, type Hex, type PublicClient } from 'viem'
import { ENGINE_BLOX_EVENTS_ABI } from '@bloxchain/sdk'
import { SEPOLIA } from '../../lib/config'
import { payRouterAbi } from '../../lib/abi/payRouter'
import { TX_STATUS } from '../../lib/blox/governance'
import { listHeld, loadPayer } from '../../lib/blox/read'
import { appendEntry, readLedger } from '../../lib/ledger/index'
import { carry } from '../../lib/agent/execute'

const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) }) as PublicClient
const d = loadPayer()
const lc = (s: string) => s.toLowerCase()
const event = ENGINE_BLOX_EVENTS_ABI.find((x: any) => x.name === 'TransactionEvent') as any
let added = 0

for (const h of await listHeld(c)) {
  if (h.status === 'pending') continue
  const id = h.bloxTxId.toString()
  const entries = readLedger()
  const req = entries.find((e) => e.kind === 'held-request' && e.bloxTxId === id)
  const kind = h.status === 'approved' ? 'held-approve' : 'held-cancel'
  if (!req || entries.some((e) => e.kind === kind && e.bloxTxId === id)) continue
  const want = h.status === 'approved' ? 'COMPLETED' : 'CANCELLED'
  const logs = await c.getLogs({ address: d.account, event, args: { txId: h.bloxTxId }, fromBlock: BigInt(req.block!), toBlock: 'latest' })
  const hit = (logs as any[]).find((l) => TX_STATUS[Number(l.args.status)] === want)
  if (!hit) throw new Error(`Bloxchain #${id} is ${h.status} but no ${want} event was found after block ${req.block}`)
  const r = await c.getTransactionReceipt({ hash: hit.transactionHash as Hex })
  if (r.status !== 'success') throw new Error(`decision tx ${r.transactionHash} reverted`)
  let amountOut: string | null = null
  if (kind === 'held-approve') {
    const paid = parseEventLogs({ abi: payRouterAbi, eventName: 'Paid', logs: r.logs.filter((l) => lc(l.address) === lc(h.router)) })
    const a = paid[0]?.args
    if (paid.length !== 1 || !a!.held || lc(a!.recipient) !== lc(req.recipient) || a!.amountIn.toString() !== req.amountIn || a!.amountOut < BigInt(req.minAmountOut))
      throw new Error(`approval ${r.transactionHash} has no Paid(held=true) matching held-request seq ${req.seq}`)
    amountOut = a!.amountOut.toString()
  }
  const e = appendEntry({ ...carry(req), kind, txHash: r.transactionHash, block: Number(r.blockNumber), status: h.status, amountOut })
  console.log(`appended seq ${e.seq} ${kind} for Bloxchain #${id}: ${SEPOLIA.explorer}/tx/${r.transactionHash}`)
  added++
}
console.log(added ? `ledger:sync appended ${added} decision(s)` : 'ledger:sync: ledger already has every decision')
