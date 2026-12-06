// pnpm uniswap:quote <name> <amount>: ENSIP-31 plan from chain, then the Uniswap Trading API quote for the same swap, side by side.
import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile('.env')
const { planPayment } = await import('../../lib/agent/index')
const { apiQuote } = await import('../../lib/uniswap/api')
const { loadPayer } = await import('../../lib/blox/read')
const { SEPOLIA } = await import('../../lib/config')

const [name, amount] = process.argv.slice(2)
if (!name || !amount) throw new Error('usage: pnpm uniswap:quote <name> <amount>')
const plan = await planPayment({ name, amount, token: 'USDC' })
if (plan.tokenOut.toLowerCase() === plan.tokenIn.toLowerCase()) throw new Error('record resolves to USDC: no swap to quote')
const api = await apiQuote({ chainId: SEPOLIA.chainId, tokenIn: plan.tokenIn, tokenOut: plan.tokenOut, amountIn: plan.amountIn, swapper: loadPayer().account, origin: plan.mode === 'held' ? 'human_mediated' : 'autonomous' })
console.log(JSON.stringify({ name, recordStatus: plan.recordStatus, tokenOut: plan.tokenOut, onchainV4Quote: plan.quoteOut.toString(), minAmountOut: plan.minAmountOut.toString(), uniswapApi: api }, null, 2))
