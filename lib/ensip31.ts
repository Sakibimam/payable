import { getAddress, isHex, type Hex } from 'viem'

export type InteropAddress = {
  chainType: 'eip155' | 'solana'
  /** EVM chain id, present when chainType is eip155 */
  chainId?: number
  /** lowercase hex for eip155; null for a Chain Identifier (native asset) */
  address: Hex | null
  /** raw bytes of this entry as lowercase hex */
  raw: Hex
}

export type PreferenceEntry = { chainId: number; token: Hex | null; raw: Hex }
export type PaymentPreference =
  | { status: 'empty' | 'malformed'; entries: [] }
  | { status: 'valid'; entries: PreferenceEntry[] }

const CHAIN_TYPES = { 0x0000: 'eip155', 0x0002: 'solana' } as const

/** Parses one ERC-7930 v1 interoperable address from the front of bytes; returns it and its byte length. */
function parseAt(b: Uint8Array, at: number): { entry: InteropAddress; end: number } {
  if (b.length - at < 5) throw new Error('ERC-7930: truncated header')
  if (b[at] !== 0x00 || b[at + 1] !== 0x01) throw new Error('ERC-7930: unsupported version')
  const ct = (b[at + 2] << 8) | b[at + 3]
  const chainType = CHAIN_TYPES[ct as keyof typeof CHAIN_TYPES]
  if (!chainType) throw new Error('ERC-7930: unknown chain type')
  const refLen = b[at + 4]
  let p = at + 5
  if (b.length - p < refLen + 1) throw new Error('ERC-7930: truncated chain reference')
  const ref = b.subarray(p, p + refLen)
  p += refLen
  const addrLen = b[p++]
  if (b.length - p < addrLen) throw new Error('ERC-7930: truncated address')
  if (refLen === 0 && addrLen === 0) throw new Error('ERC-7930: empty chain reference and address')
  const addr = b.subarray(p, p + addrLen)
  const end = p + addrLen
  const raw = ('0x' + Buffer.from(b.subarray(at, end)).toString('hex')) as Hex
  if (chainType === 'solana') {
    return { entry: { chainType, address: addrLen ? (('0x' + Buffer.from(addr).toString('hex')) as Hex) : null, raw }, end }
  }
  if (refLen === 0) throw new Error('ERC-7930: eip155 entry needs a chain reference')
  if (refLen > 6 || ref[0] === 0) throw new Error('ERC-7930: eip155 chain reference must be minimal big-endian')
  if (addrLen !== 0 && addrLen !== 20) throw new Error('ERC-7930: eip155 address must be 20 bytes')
  const chainId = ref.reduce((n, x) => n * 256 + x, 0)
  return { entry: { chainType, chainId, address: addrLen ? (('0x' + Buffer.from(addr).toString('hex')) as Hex) : null, raw }, end }
}

function toBytes(hex: Hex): Uint8Array {
  if (!isHex(hex) || hex.length % 2) throw new Error('not hex')
  return Uint8Array.from(Buffer.from(hex.slice(2), 'hex'))
}

export function parseInteropAddress(hex: Hex): InteropAddress {
  const b = toBytes(hex)
  const { entry, end } = parseAt(b, 0)
  if (end !== b.length) throw new Error('ERC-7930: trailing bytes')
  return entry
}

export function encodeInteropAddress(a: { chainId: number; address?: string | null }): Hex {
  if (!Number.isInteger(a.chainId) || a.chainId <= 0) throw new Error('bad chain id')
  let ref = a.chainId.toString(16)
  if (ref.length % 2) ref = '0' + ref
  const addr = a.address ? getAddress(a.address).slice(2).toLowerCase() : ''
  const len = (s: string) => (s.length / 2).toString(16).padStart(2, '0')
  return `0x00010000${len(ref)}${ref}${len(addr)}${addr}` as Hex
}

/** ENSIP-31: whole record is ignored if any entry is malformed. Duplicates are dropped, order is kept. */
export function parsePaymentPreference(value: Hex | undefined | null): PaymentPreference {
  if (value === undefined || value === null || value === '0x') return { status: 'empty', entries: [] }
  let b: Uint8Array
  try { b = toBytes(value) } catch { return { status: 'malformed', entries: [] } }
  if (b.length === 0) return { status: 'empty', entries: [] }
  const entries: PreferenceEntry[] = []
  const seen = new Set<string>()
  try {
    for (let at = 0; at < b.length; ) {
      const { entry, end } = parseAt(b, at)
      at = end
      if (entry.chainType !== 'eip155') throw new Error('unsupported chain type for payment')
      if (!seen.has(entry.raw)) {
        seen.add(entry.raw)
        entries.push({ chainId: entry.chainId!, token: entry.address, raw: entry.raw })
      }
    }
  } catch {
    return { status: 'malformed', entries: [] }
  }
  return { status: 'valid', entries }
}

export function encodePaymentPreference(items: { chainId: number; token?: string | null }[]): Hex {
  return ('0x' + items.map(i => encodeInteropAddress({ chainId: i.chainId, address: i.token }).slice(2)).join('')) as Hex
}

/** Entries naming the asset the sender chose, earliest first (the recipient's chain preference for that asset). */
export function entriesFor(p: PaymentPreference, isSameAsset: (e: PreferenceEntry) => boolean): PreferenceEntry[] {
  return p.entries.filter(isSameAsset)
}
