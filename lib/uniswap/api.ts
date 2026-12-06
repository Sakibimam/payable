// Uniswap Trading API (https://trade-api.gateway.uniswap.org/v1): approval check and live routed quote for the payee's chosen asset.
// Server-side only: the key comes from UNISWAP_API_KEY and never reaches a browser bundle.
import type { Address } from 'viem'

const BASE = 'https://trade-api.gateway.uniswap.org/v1'

export type ApiQuote = {
  requestId: string
  routing: string // CLASSIC | DUTCH_V2 | DUTCH_V3 | PRIORITY | ...
  amountIn: string
  amountOut: string
  hops: string[] // pool types and tokens along the route
  approvalRequired: boolean
  gasFeeUSD?: string
}

async function post(path: string, body: unknown, key: string): Promise<any> {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'x-universal-router-version': '2.0', 'x-agent-info': 'payable-agent/0.1 (ENSIP-31 payer, Bloxchain governed)' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  })
  const json = (await res.json().catch(() => ({}))) as any
  if (!res.ok) throw new Error(`uniswap api ${path} ${res.status}: ${json.detail ?? json.errorCode ?? 'no detail'}`)
  return json
}

export async function apiQuote(p: { chainId: number; tokenIn: Address; tokenOut: Address; amountIn: bigint; swapper: Address; apiKey?: string }): Promise<ApiQuote> {
  const key = p.apiKey ?? (globalThis as any).process?.env?.UNISWAP_API_KEY
  if (!key) throw new Error('UNISWAP_API_KEY is not set')
  const [approval, q] = await Promise.all([
    post('/check_approval', { walletAddress: p.swapper, token: p.tokenIn, amount: p.amountIn.toString(), chainId: p.chainId }, key),
    post('/quote', {
      type: 'EXACT_INPUT', amount: p.amountIn.toString(), tokenInChainId: p.chainId, tokenOutChainId: p.chainId,
      tokenIn: p.tokenIn, tokenOut: p.tokenOut, swapper: p.swapper, routingPreference: 'BEST_PRICE',
    }, key),
  ])
  const inner = q.quote ?? {}
  const out = inner.output?.amount ?? inner.orderInfo?.outputs?.[0]?.startAmount
  if (!out) throw new Error('uniswap api quote carries no output amount (routing ' + q.routing + ')')
  const hops = (inner.route ?? []).flat().map((h: any) => `${h.type}:${h.tokenIn?.symbol}>${h.tokenOut?.symbol}`)
  return { requestId: q.requestId, routing: q.routing, amountIn: p.amountIn.toString(), amountOut: String(out), hops, approvalRequired: approval.approval != null, gasFeeUSD: inner.gasFeeUSD }
}
