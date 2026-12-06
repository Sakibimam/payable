// ENSIP-26 records on the payer agent's name: agent-context (what the agent does, its limits and accounts) and
// agent-endpoint[mcp] / agent-endpoint[web] when those endpoints are live, and ENSIP-28 owned accounts: the agent EOA
// listed under the name with its own EIP-712 consent. Written by the agent's own key.
import { existsSync, readFileSync } from 'node:fs'
import { formatUnits } from 'viem'
import { namehash } from 'viem/ens'
import { AGENT_CONTEXT_KEY, agentEndpointKey, DEPLOYMENT_FILES, LIMITS, SEPOLIA, type PayerDeployment } from '../../lib/config'
import { resolveAgentRecords } from '../../lib/ens/index'
import { setAgentRecords, setDataRecords } from '../../lib/ens/write'
import { ACCOUNTS_CHAINS_KEY, accountsKey, consentTypedData, encodeAccounts, encodeChains, encodeProof, proofKey, resolveOwnedAccounts } from '../../lib/ens/ensip28'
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
  'MCP tools: resolve_payment_preference, quote_payment, list_held_payments at agent-endpoint[mcp] (Streamable HTTP);',
  'pay runs in the operator\'s stdio MCP server, which holds the agent key. Owned accounts: ENSIP-28 accounts[' + SEPOLIA.chainId + '].',
].join(' ')

const records: Record<string, string> = { [AGENT_CONTEXT_KEY]: context }
const web = arg('--web') ?? (existsSync('web/DEPLOY_URL') ? readFileSync('web/DEPLOY_URL', 'utf8').trim() : '')
const mcp = arg('--mcp') ?? process.env.AGENT_MCP_URL ?? env.AGENT_MCP_URL ?? (web ? web.replace(/\/$/, '') + '/api/mcp' : undefined)
if (mcp) records[agentEndpointKey('mcp')] = mcp
if (web) records[agentEndpointKey('web')] = web
for (const u of [mcp, web]) if (u && !/^https:\/\//.test(u)) throw new Error('endpoint must be an https URL: ' + u)

if (mcp) {
  const init = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'payable-ens', version: '1' } } }) })
    .then(r => r.json(), () => null) as any
  if (init?.result?.serverInfo?.name !== 'payable') throw new Error('no payable MCP server answers at ' + mcp)
}
const hash = await setAgentRecords(agent, d.agentName, records)
const got = await resolveAgentRecords(d.agentName, client as any)
for (const [k, v] of Object.entries(records)) if (got[k] !== v) throw new Error(`${k} does not resolve through the Universal Resolver`)
const r = await client.getTransactionReceipt({ hash })
d.txs.agentRecords = { hash, block: Number(r.blockNumber) }
saveDeployment(d)
console.log(`${d.agentName} ENSIP-26 records: ${Object.keys(records).join(', ')} ${link(hash)}`)

// ENSIP-28: list the agent EOA on Sepolia with its consent, valid for 90 days from the latest block.
const node = namehash(d.agentName)
const expiresAt = (await client.getBlock()).timestamp + 90n * 86_400n
const signature = await agent.signTypedData(consentTypedData({ node, recordsChainId: SEPOLIA.chainId, accountChainId: SEPOLIA.chainId, account: agent.account.address, expiresAt }))
const owned = await setDataRecords(agent, d.agentName, {
  [accountsKey(SEPOLIA.chainId)]: encodeAccounts([agent.account.address]),
  [proofKey(SEPOLIA.chainId, agent.account.address)]: encodeProof(expiresAt, signature),
  [ACCOUNTS_CHAINS_KEY]: encodeChains([SEPOLIA.chainId]),
})
const verified = await resolveOwnedAccounts(d.agentName, SEPOLIA.chainId, client as any)
if (verified.length !== 1 || !verified[0].ok) throw new Error('ENSIP-28 owned account does not verify: ' + JSON.stringify(verified))
d.txs.ownedAccounts = { hash: owned, block: Number((await client.getTransactionReceipt({ hash: owned })).blockNumber) }
saveDeployment(d)
console.log(`${d.agentName} ENSIP-28 owned account ${agent.account.address} verified until ${new Date(Number(expiresAt) * 1000).toISOString()} ${link(owned)}`)
if (!mcp) console.log('agent-endpoint[mcp] not set: pass --mcp <https url> (or AGENT_MCP_URL) once the MCP server has a public endpoint, then re-run')
