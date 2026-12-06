// GET /api/quote?tokenOut=0x..&amount=<usdc base units>[&origin=human_mediated]: the Uniswap Trading API quote for the payer account's swap.
// The Uniswap key lives in this function's environment; the browser only sees the routed result.
import { isAddress, getAddress } from 'viem'
import { apiQuote } from '../lib/uniswap/api'
import { SEPOLIA } from '../lib/config'
import { loadPayer } from '../lib/blox/read'

export default async function handler(req: any, res: any) {
  const q = req.query ?? Object.fromEntries(new URL(req.url, 'http://x').searchParams)
  if (!isAddress(String(q.tokenOut)) || !/^\d{1,12}$/.test(String(q.amount))) return res.status(400).json({ error: 'tokenOut (address) and amount (USDC base units) are required' })
  try {
    const r = await apiQuote({ chainId: SEPOLIA.chainId, tokenIn: SEPOLIA.tokens.USDC.address, tokenOut: getAddress(String(q.tokenOut)), amountIn: BigInt(q.amount), swapper: loadPayer().account, origin: q.origin === 'human_mediated' ? 'human_mediated' : 'autonomous' })
    res.setHeader('cache-control', 'no-store')
    return res.status(200).json(r)
  } catch (e: any) {
    return res.status(502).json({ error: String(e?.message ?? e).slice(0, 300) })
  }
}
