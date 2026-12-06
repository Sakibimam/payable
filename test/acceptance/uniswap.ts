// Live Uniswap Trading API check against the payee's published preference, plus a must-fail case (bad key).
import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile('.env')
import { planPayment } from '../../lib/agent/index.ts'
import { apiQuote } from '../../lib/uniswap/api.ts'
import { loadPayer } from '../../lib/blox/read.ts'
import { SEPOLIA } from '../../lib/config.ts'

const fail = (m: string) => { console.error('uniswap acceptance FAILED:', m); process.exit(1) }
const name = process.env.PAYEE_ENS_NAME ?? 'maya.eth'
const plan = await planPayment({ name, amount: '1', token: 'USDC' })
if (plan.tokenOut.toLowerCase() === plan.tokenIn.toLowerCase()) fail('payee record resolved to USDC, nothing to swap')
const args = { chainId: SEPOLIA.chainId, tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, amountIn: plan.amountIn, swapper: loadPayer().account }
const q = await apiQuote(args)
if (!q.requestId || !q.routing || !(BigInt(q.amountOut) > 0n)) fail('api quote has no id, routing or output: ' + JSON.stringify(q))
const ratio = Number(BigInt(q.amountOut) * 10_000n / plan.quoteOut) / 10_000
if (ratio < 0.5 || ratio > 2) fail(`api output ${q.amountOut} is wildly off the on-chain v4 quote ${plan.quoteOut}`)
const bad = await apiQuote({ ...args, apiKey: 'not-a-key' }).then(() => true, () => false)
if (bad) fail('a bogus api key was accepted')
console.log('uniswap acceptance ok:', q.requestId, q.routing, 'out', q.amountOut, 'vs onchain', plan.quoteOut.toString(), q.hops.join(' | '))
