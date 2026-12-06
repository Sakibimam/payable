import { keccak256, stringToHex, type Hex } from 'viem'
import type { LedgerEntry } from '../config'

// Browser-safe hash chain over ledger entries. hash = keccak256(canonical JSON of every other field).

export const GENESIS = ('0x' + '0'.repeat(64)) as Hex

const canonical = (v: unknown): string =>
  Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']'
  : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical((v as any)[k])).join(',') + '}'
  : JSON.stringify(v)

export function hashEntry(e: Omit<LedgerEntry, 'hash'>): Hex {
  const { hash: _drop, ...rest } = e as LedgerEntry
  return keccak256(stringToHex(canonical(rest)))
}

export function verifyChain(entries: LedgerEntry[]): { ok: true } | { ok: false; seq: number; reason: string } {
  let prev = GENESIS
  for (const [i, e] of entries.entries()) {
    if (e.seq !== i) return { ok: false, seq: e.seq, reason: `expected seq ${i}` }
    if (e.prevHash !== prev) return { ok: false, seq: e.seq, reason: 'prevHash does not match the previous entry' }
    if (hashEntry(e) !== e.hash) return { ok: false, seq: e.seq, reason: 'hash does not match the entry contents' }
    prev = e.hash
  }
  return { ok: true }
}
