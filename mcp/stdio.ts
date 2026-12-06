// Payable MCP server (stdio). Claude Desktop launches it; stdout carries the protocol only.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

console.log = console.error // any library logging must not corrupt the JSON-RPC stream
process.chdir(join(import.meta.dirname, '..'))
if (existsSync('.env')) process.loadEnvFile('.env')

const { resolvePreference } = await import('../lib/ens/index')
const { planPayment, sepoliaClient, toJson } = await import('../lib/agent/index')
const { listHeld } = await import('../lib/blox/read')

const client = sepoliaClient()
const ok = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(toJson(v), null, 2) }] })
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] })
const run = (f: () => Promise<unknown>) => f().then(ok, fail)

const payArgs = {
  name: z.string().describe('payee ENS name, e.g. alice.eth (Sepolia ENSv2)'),
  amount: z.string().describe('amount of USDC to spend, decimal, e.g. "5" or "2.5"'),
  token: z.literal('USDC').default('USDC').describe('asset the payer spends; the payee receives what their ENSIP-31 record asks for'),
}

const server = new McpServer({ name: 'payable', version: '0.1.0' })

server.registerTool('resolve_payment_preference', {
  description: "Read an ENS name's ENSIP-31 payment-preference record and addr record live from Sepolia ENSv2.",
  inputSchema: { name: payArgs.name },
}, ({ name }) => run(() => resolvePreference(name, client)))

server.registerTool('quote_payment', {
  description: 'Plan a payment without sending it: recipient, the asset the payee asked for (tokenOut), live Uniswap v4 quote, minimum out and whether it settles instantly, is held for owner approval, or is refused.',
  inputSchema: payArgs,
}, a => run(() => planPayment({ name: a.name, amount: a.amount, token: 'USDC' }, client)))

server.registerTool('pay', {
  description: "Pay an ENS name from the Bloxchain governed account. USDC is swapped on Uniswap v4 into the asset the payee's ENSIP-31 record asks for. Payments above the instant cap are held in the time lock until the human owner approves. Returns the ledger entry and an Etherscan link.",
  inputSchema: payArgs,
}, a => run(async () => {
  const plan = await planPayment({ name: a.name, amount: a.amount, token: 'USDC' }, client)
  const { executePlan, explorerTx } = await import('../lib/agent/execute')
  const entry = await executePlan(plan, { client })
  return { mode: plan.mode, reason: plan.reason, recipient: entry.recipient, tokenOut: entry.tokenOut, entry, explorer: entry.txHash ? explorerTx(entry.txHash) : null }
}))

server.registerTool('list_held_payments', {
  description: 'List payments waiting in the Bloxchain time lock (and their approved or cancelled state).',
  inputSchema: {},
}, () => run(async () => (await listHeld(client)).map(h => ({ ...h, recipient: h.params.recipient, tokenOut: h.params.tokenOut }))))

await server.connect(new StdioServerTransport())
