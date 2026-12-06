// Payable MCP tools, shared by the local stdio server (all four tools, holds the agent key) and the public
// Streamable HTTP endpoint at /api/mcp (read tools only: no signing key ever leaves the operator's machine).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { PublicClient } from 'viem'
import { z } from 'zod'
import { resolveAgentRecords, resolvePreference } from '../lib/ens/index'
import { verifyAgentLink } from '../lib/ens/ensip25'
import { resolveOwnedAccounts } from '../lib/ens/ensip28'
import { SEPOLIA } from '../lib/config'
import { planPayment, toJson } from '../lib/agent/index'
import { listHeld } from '../lib/blox/read'

const ok = (v: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(toJson(v), null, 2) }] })
const fail = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] })
const run = (f: () => Promise<unknown>) => f().then(ok, fail)

const payArgs = {
  name: z.string().describe('payee ENS name, e.g. alice.eth (Sepolia ENSv2)'),
  amount: z.string().describe('amount of USDC to spend, decimal, e.g. "5" or "2.5"'),
  token: z.literal('USDC').default('USDC').describe('asset the payer spends; the payee receives what their ENSIP-31 record asks for'),
}

export function registerTools(server: McpServer, client: PublicClient, opts: { pay: boolean }): void {
  server.registerTool('resolve_payment_preference', {
    description: "Read an ENS name's ENSIP-31 payment-preference record and addr record live from Sepolia ENSv2.",
    inputSchema: { name: payArgs.name },
  }, ({ name }) => run(() => resolvePreference(name, client)))

  server.registerTool('resolve_agent_identity', {
    description: "Read an ENS name as an agent identity, live from Sepolia ENSv2: ENSIP-26 agent-context and endpoints, the ENSIP-25 link to its ERC-8004 registry entry verified in both directions, and its ENSIP-28 owned accounts with each account's signed consent checked.",
    inputSchema: { name: payArgs.name },
  }, ({ name }) => run(async () => {
    const [records, link, accounts] = await Promise.all([resolveAgentRecords(name, client), verifyAgentLink(name, client), resolveOwnedAccounts(name, SEPOLIA.chainId, client)])
    return { name, records, link, accounts }
  }))

  server.registerTool('quote_payment', {
    description: 'Plan a payment without sending it: recipient, the asset the payee asked for (tokenOut), live Uniswap v4 quote, minimum out and whether it settles instantly, is held for owner approval, or is refused.',
    inputSchema: payArgs,
  }, a => run(() => planPayment({ name: a.name, amount: a.amount, token: 'USDC' }, client)))

  if (opts.pay) server.registerTool('pay', {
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
}
