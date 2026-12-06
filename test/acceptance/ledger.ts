// Lead-owned acceptance check. The hash chain must verify, and must break when any field is edited.
import { readFileSync } from 'node:fs'
import { verifyChain } from '../../lib/ledger/chain.ts'
import type { LedgerEntry } from '../../lib/config.ts'
import { createPublicClient, http, type PublicClient } from 'viem'
import { SEPOLIA } from '../../lib/config.ts'
import { auditLedger } from '../../lib/ledger/audit.ts'

const fail = (m: string) => { console.error('ledger acceptance FAILED:', m); process.exit(1) }
const entries = readFileSync('ledger/payments.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l) as LedgerEntry)
if (entries.length < 3) fail('need at least 3 live ledger entries')
if (!verifyChain(entries).ok) fail('real ledger does not verify')
for (const i of [0, entries.length - 1]) {
  const t = structuredClone(entries); t[i] = { ...t[i], amountIn: (BigInt(t[i].amountIn) + 1n).toString() }
  if (verifyChain(t).ok) fail('edited entry ' + i + ' still verifies')
}
if (verifyChain(entries.filter((_, i) => i !== 1)).ok) fail('dropped entry still verifies')
// Dropping entries from the end keeps the hash chain valid; the audit against Sepolia must still catch it.
const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) }) as PublicClient
const full = await auditLedger(entries, c)
if (!full.ok) fail('live ledger audit fails: ' + JSON.stringify(full.checks.filter(x => !x.ok)))
const lastOnChain = entries.map(e => !!e.txHash).lastIndexOf(true)
const cut = await auditLedger(entries.slice(0, lastOnChain), c)
if (!verifyChain(entries.slice(0, lastOnChain)).ok) fail('truncated ledger should still verify as a chain')
if (cut.ok) fail('audit passes with the last on-chain entry dropped')
if ((await auditLedger(entries.slice(0, -3), c)).ok) fail('audit passes with the last 3 entries dropped')
console.log('ledger acceptance ok:', entries.length, 'entries; truncation caught:', cut.checks.filter(x => !x.ok).map(x => x.what + ': ' + x.reason).join('; '))
