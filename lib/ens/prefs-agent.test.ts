import { describe, expect, it } from 'vitest'
import { SEPOLIA } from '../config'
import { decideEntries, parseTarget } from './prefs-agent'

describe('payee agent preference policy', () => {
  it('parses the payment-target goal and rejects malformed ones', () => {
    expect(parseTarget('0.0003')).toBe(300_000_000_000_000n)
    expect(parseTarget(' 2 ')).toBe(2_000_000_000_000_000_000n)
    for (const bad of ['', '0', '-1', '1e3', '0.0000000000000000001', 'abc', '1,5']) expect(parseTarget(bad), bad).toBeNull()
  })
  it('asks for WETH until the goal is met, then USDC first with WETH as the fallback', () => {
    const order = (b: bigint, t: bigint) => decideEntries(b, t).map(e => (e.token === SEPOLIA.tokens.WETH.address ? 'WETH' : 'USDC'))
    expect(order(99n, 100n)).toEqual(['WETH', 'USDC'])
    expect(order(100n, 100n)).toEqual(['USDC', 'WETH'])
    expect(order(0n, 1n)).toEqual(['WETH', 'USDC'])
  })
})
