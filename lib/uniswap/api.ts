// Uniswap Trading API (https://trade-api.gateway.uniswap.org/v1): approval check and live routed quote for the payee's chosen asset.
// Server-side only: the key comes from UNISWAP_API_KEY and never reaches a browser bundle.
import type { Address } from 'viem'

const BASE = 'https://trade-api.gateway.uniswap.org/v1'

/** autonomous: the agent initiated the payment. human_mediated: an owner-gated hold the owner approves. */
export type DecisionOrigin = 'autonomous' | 'human_mediated'

export const agentInfo = (origin: DecisionOrigin) => JSON.stringify({ decision_origin: origin, integration_name: 'payable', version: '1.0.0' })

export type ApiQuote = {
  requestId: string
  routing: string // CLASSIC | DUTCH_V2 | DUTCH_V3 | PRIORITY | ...
  amountIn: string
  amountOut: string
  hops: string[] // pool types and tokens along the route
  approvalRequired: boolean
  gasFeeUSD?: string
  origin: DecisionOrigin
  quotedAt: string // ISO time the API answered
  latencyMs: number
}

async function post(path: string, body: unknown, key: string, origin: DecisionOrigin): Promise<any> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'x-universal-router-version': '2.0', 'x-agent-info': agentInfo(origin) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })
  const json = (await res.json().catch(() => ({}))) as any
  if (!res.ok) throw new Error(`uniswap api ${path} ${res.status}: ${json.detail ?? json.errorCode ?? 'no detail'}`)
  return json
}

export async function apiQuote(p: { chainId: number; tokenIn: Address; tokenOut: Address; amountIn: bigint; swapper: Address; origin?: DecisionOrigin; apiKey?: string }): Promise<ApiQuote> {
  const key = p.apiKey ?? (globalThis as any).process?.env?.UNISWAP_API_KEY
  if (!key) throw new Error('UNISWAP_API_KEY is not set')
  const origin = p.origin ?? 'autonomous'
  const t0 = Date.now()
  const [approval, q] = await Promise.all([
    post('/check_approval', { walletAddress: p.swapper, token: p.tokenIn, amount: p.amountIn.toString(), chainId: p.chainId }, key, origin),
    post('/quote', {
      type: 'EXACT_INPUT', amount: p.amountIn.toString(), tokenInChainId: p.chainId, tokenOutChainId: p.chainId,
      tokenIn: p.tokenIn, tokenOut: p.tokenOut, swapper: p.swapper, routingPreference: 'BEST_PRICE',
    }, key, origin),
  ])
  const inner = q.quote ?? {}
  const out = inner.output?.amount ?? inner.orderInfo?.outputs?.[0]?.startAmount
  if (!out) throw new Error('uniswap api quote carries no output amount (routing ' + q.routing + ')')
  const hops = (inner.route ?? []).flat().map((h: any) => `${h.type}:${h.tokenIn?.symbol}>${h.tokenOut?.symbol}`)
  return { requestId: q.requestId, routing: q.routing, amountIn: p.amountIn.toString(), amountOut: String(out), hops, approvalRequired: approval.approval != null, gasFeeUSD: inner.gasFeeUSD, origin, quotedAt: new Date().toISOString(), latencyMs: Date.now() - t0 }
}
