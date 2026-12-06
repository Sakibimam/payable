// Lead-owned acceptance check. The hash chain must verify, and must break when any field is edited.
import { readFileSync } from 'node:fs'
import { verifyChain } from '../../lib/ledger/chain.ts'
import type { LedgerEntry } from '../../lib/config.ts'

const fail = (m: string) => { console.error('ledger acceptance FAILED:', m); process.exit(1) }
const entries = readFileSync('ledger/payments.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l) as LedgerEntry)
if (entries.length < 3) fail('need at least 3 live ledger entries')
if (!verifyChain(entries).ok) fail('real ledger does not verify')
for (const i of [0, entries.length - 1]) {
  const t = structuredClone(entries); t[i] = { ...t[i], amountIn: (BigInt(t[i].amountIn) + 1n).toString() }
  if (verifyChain(t).ok) fail('edited entry ' + i + ' still verifies')
}
if (verifyChain(entries.filter((_, i) => i !== 1)).ok) fail('dropped entry still verifies')
console.log('ledger acceptance ok:', entries.length, 'entries')
