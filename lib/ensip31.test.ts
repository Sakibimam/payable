import { describe, it, expect } from 'vitest'
import { parseInteropAddress, encodeInteropAddress, parsePaymentPreference, entriesFor, encodePaymentPreference } from './ensip31'

const USDC_ETH = '0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
const USDC_BASE = '0x0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const NATIVE_ETH = '0x00010000010100'
const SPEC_RECORD = '0x' + [USDC_ETH, USDC_BASE, NATIVE_ETH].map(h => h.slice(2)).join('')
const NVDA = '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC'
const USDG = '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168'
const NVDA_RH = `0x0001000002123714${NVDA.slice(2).toLowerCase()}` as const

describe('ERC-7930 entry', () => {
  it('parses the spec USDC example', () => {
    const a = parseInteropAddress(USDC_ETH)
    expect(a).toMatchObject({ chainType: 'eip155', chainId: 1, address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' })
  })
  it('parses a native chain identifier (zero-length address)', () => {
    const a = parseInteropAddress(NATIVE_ETH)
    expect(a.chainId).toBe(1)
    expect(a.address).toBeNull()
  })
  it('parses a two byte chain reference (Robinhood 4663 = 0x1237)', () => {
    expect(parseInteropAddress(NVDA_RH)).toMatchObject({ chainId: 4663, address: NVDA.toLowerCase() })
  })
  it('encode is the inverse of parse and lowercases', () => {
    expect(encodeInteropAddress({ chainId: 4663, address: NVDA })).toBe(NVDA_RH)
    expect(encodeInteropAddress({ chainId: 1 })).toBe(NATIVE_ETH)
    expect(encodeInteropAddress({ chainId: 8453, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' })).toBe(USDC_BASE)
  })
  it.each([
    ['truncated address', USDC_ETH.slice(0, -2)],
    ['version 2', '0x0002' + USDC_ETH.slice(6)],
    ['no chain reference and no address', '0x000100000000'],
    ['leading zero chain reference', '0x0001000002000114' + 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
    ['zero chain id', '0x00010000010014' + 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
    ['19 byte evm address', '0x00010000010113' + 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb'],
    ['trailing byte', USDC_ETH + '00'],
    ['too short for header', '0x0001'],
    ['evm address without chain reference', '0x00010000' + '00' + '14' + 'a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
  ])('rejects %s', (_n, hex) => {
    expect(() => parseInteropAddress(hex as `0x${string}`)).toThrow()
  })
})

describe('ENSIP-31 payment-preference record', () => {
  it('parses the 62 byte spec example in order', () => {
    expect((SPEC_RECORD.length - 2) / 2).toBe(62)
    const p = parsePaymentPreference(SPEC_RECORD as `0x${string}`)
    expect(p.status).toBe('valid')
    expect(p.entries.map(e => [e.chainId, e.token])).toEqual([
      [1, '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'],
      [8453, '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'],
      [1, null],
    ])
  })
  it('absent and empty records express no preference', () => {
    expect(parsePaymentPreference(undefined)).toEqual({ status: 'empty', entries: [] })
    expect(parsePaymentPreference('0x')).toEqual({ status: 'empty', entries: [] })
  })
  it('ignores the WHOLE record if any entry is malformed, even when earlier entries are valid', () => {
    const bad = (SPEC_RECORD + '0001') as `0x${string}`
    expect(parsePaymentPreference(bad)).toEqual({ status: 'malformed', entries: [] })
    const bad2 = ('0x' + USDC_ETH.slice(2) + '0002' + USDC_BASE.slice(6)) as `0x${string}`
    expect(parsePaymentPreference(bad2)).toEqual({ status: 'malformed', entries: [] })
  })
  it('rejects non-hex input as malformed', () => {
    expect(parsePaymentPreference('0xzz' as any).status).toBe('malformed')
  })
  it('keeps chain preference order per asset and does not reorder', () => {
    const rec = encodePaymentPreference([
      { chainId: 4663, token: NVDA },
      { chainId: 4663, token: USDG },
      { chainId: 8453, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
    ])
    const p = parsePaymentPreference(rec)
    expect(p.entries.map(e => e.chainId)).toEqual([4663, 4663, 8453])
    expect(p.entries[0].token).toBe(NVDA.toLowerCase())
  })
  it('entriesFor returns the earliest matching entries first for the asset the sender chose', () => {
    const rec = encodePaymentPreference([
      { chainId: 8453, token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
      { chainId: 4663, token: NVDA },
      { chainId: 1, token: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' },
    ])
    const p = parsePaymentPreference(rec)
    const usdc = new Set(['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'])
    expect(entriesFor(p, e => !!e.token && usdc.has(e.token)).map(e => e.chainId)).toEqual([8453, 1])
  })
  it('does not repeat duplicate entries', () => {
    const rec = encodePaymentPreference([{ chainId: 4663, token: NVDA }, { chainId: 4663, token: NVDA }])
    expect(parsePaymentPreference(rec).entries).toHaveLength(1)
  })
})
