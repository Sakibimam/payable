// pnpm ledger:audit [--json]: verifies the hash chain, then checks every entry with a txHash against Sepolia.
import { createPublicClient, http, parseEventLogs } from 'viem'
import { readLedger, verifyChain } from '../../lib/ledger/index'
import { loadPayer } from '../../lib/blox/read'
import { payRouterAbi } from '../../lib/abi/payRouter'
import { SEPOLIA } from '../../lib/config'

const entries = readLedger()
const chain = verifyChain(entries)
const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) })
const router = loadPayer().payRouter.toLowerCase()
const checks = []
for (const e of entries) {
  if (!e.txHash) { checks.push({ seq: e.seq, kind: e.kind, ok: e.kind === 'rejected', reason: 'no transaction' }); continue }
  const r = await c.getTransactionReceipt({ hash: e.txHash })
  const paid = parseEventLogs({ abi: payRouterAbi, eventName: 'Paid', logs: r.logs.filter(l => l.address.toLowerCase() === router) })
  let reason = ''
  if (r.status !== 'success') reason = 'receipt reverted'
  else if (Number(r.blockNumber) !== e.block) reason = `block ${r.blockNumber} != ${e.block}`
  else if (e.amountOut !== null) {
    const p = paid[0]?.args
    if (paid.length !== 1 || p!.amountOut.toString() !== e.amountOut || p!.recipient.toLowerCase() !== e.recipient.toLowerCase() || p!.tokenOut.toLowerCase() !== e.tokenOut.toLowerCase()) reason = 'Paid event does not match entry'
  } else if (paid.length) reason = 'unexpected Paid event'
  checks.push({ seq: e.seq, kind: e.kind, txHash: e.txHash, ok: !reason, reason: reason || 'matches chain' })
}
const ok = chain.ok && entries.length > 0 && checks.every(x => x.ok)
const out = { ok, entries: entries.length, chain, checks }
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2))
else { for (const x of checks) console.log(x.ok ? 'ok ' : 'BAD', x.seq, x.kind, x.reason); console.log(ok ? 'ledger audit ok' : 'ledger audit FAILED', JSON.stringify(chain)) }
process.exit(ok ? 0 : 1)
