// ENSIP-25 on live Sepolia: each payee agent registers in the ERC-8004 Identity Registry claiming its ENS name, and the
// name's owner attests the entry with agent-registration[<ERC-7930 registry>][<agentId>]. Idempotent: a name that already
// verifies both ways is left alone.
// usage: pnpm ens:registry [name ...]    (default: the payee and malformed-demo names)
import type { Hex } from 'viem'
import { verifyAgentLink } from '../../lib/ens/ensip25'
import { linkNameToAgent, registerAgentIdentity } from '../../lib/ens/agents'
import { assertLiveSepolia, client, link, readDeployment, saveDeployment, wallet } from './lib'

await assertLiveSepolia()
const d = readDeployment()
if (!d.payeeName || !d.malformedName) throw new Error('run scripts/ens/register.ts first')
const names = process.argv.slice(2).filter(a => !a.startsWith('--'))
const targets = names.length ? names : [d.payeeName, d.malformedName]
const owner = wallet('PAYEE') // owns the payee names
const agent = wallet('PAYEE_AGENT') // the payee's agent registers itself
const web = 'https://payable-five.vercel.app'

for (const name of targets) {
  const before = await verifyAgentLink(name, client as any)
  if (before.verified) { console.log(`${name} already verified both ways (registry entry ${before.agentId})`); continue }
  const reg = await registerAgentIdentity(agent, {
    name, description: `Payment agent for ${name}. Receives payments in the asset ${name} publishes (ENSIP-31) and updates that preference itself.`,
    services: [{ name: 'web', endpoint: web }, { name: 'MCP', endpoint: web + '/api/mcp', version: '2025-06-18' }],
  })
  console.log(`${name}: ERC-8004 entry ${reg.agentId} registered ${link(reg.register.hash)} uri ${link(reg.uri.hash)}`)
  const linkTx = await linkNameToAgent(owner, name, reg.agentId)
  const after = await verifyAgentLink(name, client as any)
  if (!after.verified) throw new Error(name + ' does not verify after linking: ' + after.reason)
  const ref = async (hash: Hex) => ({ hash, block: Number((await client.getTransactionReceipt({ hash })).blockNumber) })
  d.agents = { ...d.agents, [name]: { agentId: reg.agentId.toString(), agent: agent.account.address, register: await ref(reg.register.hash), uri: await ref(reg.uri.hash), link: await ref(linkTx) } }
  saveDeployment(d)
  console.log(`${name}: ENSIP-25 link published ${link(linkTx)} -> verified both ways`)
}
