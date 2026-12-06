import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { LedgerEntry } from '../config'
import { GENESIS, hashEntry, verifyChain } from './chain'

export { GENESIS, hashEntry, verifyChain }
export const LEDGER_FILE = 'ledger/payments.jsonl'

export function readLedger(file = LEDGER_FILE): LedgerEntry[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as LedgerEntry)
}

/** Appends one entry linked to the last one. Refuses to extend a ledger that no longer verifies. */
export function appendEntry(e: Omit<LedgerEntry, 'seq' | 'ts' | 'prevHash' | 'hash'>, file = LEDGER_FILE): LedgerEntry {
  const all = readLedger(file)
  const v = verifyChain(all)
  if (!v.ok) throw new Error(`ledger ${file} is broken at seq ${v.seq}: ${v.reason}`)
  const last = all.at(-1)
  const body = { seq: all.length, ts: new Date().toISOString(), prevHash: last?.hash ?? GENESIS, ...e }
  const entry = { ...body, hash: hashEntry(body) } as LedgerEntry
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, JSON.stringify(entry) + '\n')
  return entry
}
