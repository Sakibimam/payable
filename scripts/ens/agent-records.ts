// ENSIP-26 records on the payer agent's name: agent-context (what the agent does, its limits and accounts) and
// agent-endpoint[mcp] / agent-endpoint[web] when those endpoints are live. Written by the agent's own key.
import { existsSync, readFileSync } from 'node:fs'
import { formatUnits } from 'viem'
import { AGENT_CONTEXT_KEY, agentEndpointKey, DEPLOYMENT_FILES, LIMITS, SEPOLIA, type PayerDeployment } from '../../lib/config'
import { resolveAgentRecords } from '../../lib/ens/index'
import { setAgentRecords } from '../../lib/ens/write'
import { arg, assertLiveSepolia, client, env, link, readDeployment, saveDeployment, wallet } from './lib'

await assertLiveSepolia()
const d = readDeployment()
if (!d.agentName) throw new Error('run scripts/ens/register.ts first')
const agent = wallet('AGENT')
const payer: PayerDeployment | null = existsSync(DEPLOYMENT_FILES.payer) ? JSON.parse(readFileSync(DEPLOYMENT_FILES.payer, 'utf8')) : null
const usdc = (v: bigint) => formatUnits(v, SEPOLIA.tokens.USDC.decimals)

const context = [
  `Payable payer agent (${agent.account.address}). Pays ENS names the way the name asks to be paid:`,
  `reads the payee's ENSIP-31 payment-preference record, converts USDC on Uniswap v4 (Ethereum Sepolia, chain ${SEPOLIA.chainId})`,
  `and delivers the payee's first preferred token to the payee's addr record. Payments leave a Bloxchain governed account`,
  payer ? `(${payer.account}) through PayRouter ${payer.payRouter}` : '(Bloxchain BasicAccount) through PayRouter',
  `up to ${usdc(LIMITS.cap)} USDC at once; up to ${usdc(LIMITS.heldMax)} USDC waits in the time lock for the owner to approve.`,
  'MCP tools: resolve_payment_preference, quote_payment, pay, list_held_payments.',
].join(' ')

const records: Record<string, string> = { [AGENT_CONTEXT_KEY]: context }
const mcp = arg('--mcp') ?? process.env.AGENT_MCP_URL ?? env.AGENT_MCP_URL
if (mcp) records[agentEndpointKey('mcp')] = mcp
const web = arg('--web') ?? (existsSync('web/DEPLOY_URL') ? readFileSync('web/DEPLOY_URL', 'utf8').trim() : '')
if (web) records[agentEndpointKey('web')] = web
for (const u of [mcp, web]) if (u && !/^https:\/\//.test(u)) throw new Error('endpoint must be an https URL: ' + u)

const hash = await setAgentRecords(agent, d.agentName, records)
const got = await resolveAgentRecords(d.agentName, client as any)
for (const [k, v] of Object.entries(records)) if (got[k] !== v) throw new Error(`${k} does not resolve through the Universal Resolver`)
const r = await client.getTransactionReceipt({ hash })
d.txs.agentRecords = { hash, block: Number(r.blockNumber) }
saveDeployment(d)
console.log(`${d.agentName} ENSIP-26 records: ${Object.keys(records).join(', ')} ${link(hash)}`)
if (!mcp) console.log('agent-endpoint[mcp] not set: pass --mcp <https url> (or AGENT_MCP_URL) once the MCP server has a public endpoint, then re-run')
