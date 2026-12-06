import { describe, it, expect, vi, afterEach } from 'vitest'
import { apiQuote, agentInfo } from './api'

const A = '0x0000000000000000000000000000000000000001' as const
afterEach(() => vi.unstubAllGlobals())

describe('Trading API attribution', () => {
  it('sends x-agent-info with the decision origin on every call', async () => {
    const seen: Record<string, string>[] = []
    vi.stubGlobal('fetch', async (_u: string, init: any) => {
      seen.push(init.headers)
      return new Response(JSON.stringify({ requestId: 'r', routing: 'CLASSIC', quote: { output: { amount: '7' }, route: [] }, approval: null }), { status: 200 })
    })
    const base = { chainId: 11155111, tokenIn: A, tokenOut: A, amountIn: 1n, swapper: A, apiKey: 'k' }
    const q = await apiQuote({ ...base, origin: 'human_mediated' })
    expect(seen).toHaveLength(2)
    for (const h of seen) expect(JSON.parse(h['x-agent-info'])).toEqual({ decision_origin: 'human_mediated', integration_name: 'payable', version: '1.0.0' })
    expect(q.origin).toBe('human_mediated')
    expect(JSON.parse(agentInfo('autonomous')).decision_origin).toBe('autonomous')
  })
})
