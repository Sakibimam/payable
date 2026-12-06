// An agent fleet as an ENSv2 subtree on live Sepolia, all under one parent name:
//   <agent>.payable-agents.eth  ->  its own account (addr), its own ENSIP-31 payment preference,
//   ENSIP-26 agent-context / agent-endpoint[web] / agent-endpoint[mcp], ENSIP-25 link to its ERC-8004 entry,
//   ENSIP-28 owned account with the agent's own signed consent, and an EAC grant limited to its own payment-preference.
// ghost has records but no ERC-8004 link (a payer refuses it); weak is spawned, then pruned by the manager.
// Idempotent: every step is recorded in deployments/ens.sepolia.json and skipped when present.
import { parseEther, type Address, type Hex } from 'viem'
import { sendTransaction, waitForTransactionReceipt } from 'viem/actions'
import { AGENT_CONTEXT_KEY, agentEndpointKey, PAYMENT_PREFERENCE_KEY, SEPOLIA, type FleetEvidence, type TxRef } from '../../lib/config'
import { encodePaymentPreference } from '../../lib/ensip31'
import { resolvePreference, resolveAgentRecords } from '../../lib/ens/index'
import { deployResolver, registerEthName } from '../../lib/ens/register'
import { emptyRecords, pruneSubname, spawnSubname, subnameStatus, wireFleetRegistry } from '../../lib/ens/fleet'
import { AGENT_ID_KEY, registrationKey, verifyAgentLink } from '../../lib/ens/ensip25'
import { registerAgentIdentity } from '../../lib/ens/agents'
import { ACCOUNTS_CHAINS_KEY, accountsKey, consentTypedData, encodeAccounts, encodeChains, encodeProof, proofKey, resolveOwnedAccounts } from '../../lib/ens/ensip28'
import { grantPreferenceRole, setAgentRecords, setRecords } from '../../lib/ens/write'
import { assertLiveSepolia, client, link, readDeployment, saveDeployment, wallet } from './lib'
import { namehash } from 'viem/ens'

await assertLiveSepolia()
const d = readDeployment()
const manager = wallet('PAYEE')
const PARENT = 'payable-agents.eth'
const web = 'https://payable-five.vercel.app'
const USDC = SEPOLIA.tokens.USDC.address, WETH = SEPOLIA.tokens.WETH.address
const ref = async (hash: Hex): Promise<TxRef> => ({ hash, block: Number((await client.getTransactionReceipt({ hash })).blockNumber) })

// Parent: resolver, the .eth registration, then its UserRegistry wired in as subregistry. Each stage is saved before the next.
const parentLabel = PARENT.replace('.eth', '')
d.fleet ??= { parent: PARENT, resolver: '0x', subregistry: '0x', manager: manager.account.address, agents: {}, txs: {} } as unknown as FleetEvidence
const F = d.fleet
if (!F.txs.deployResolver) { const r = await deployResolver(manager); F.resolver = r.resolver; F.txs.deployResolver = { hash: r.hash, block: r.block }; saveDeployment(d) }
if (!F.txs.registerParent) { const r = await registerEthName(manager, { label: parentLabel, owner: manager.account.address, resolver: F.resolver }); F.txs.registerParent = r.register; saveDeployment(d); console.log(`${PARENT} registered ${link(r.register.hash)}`) }
if (!F.txs.wireSubregistry) {
  const w = await wireFleetRegistry(manager, parentLabel)
  F.subregistry = w.subregistry; F.txs.deploySubregistry = w.deploy; F.txs.wireSubregistry = w.wire; saveDeployment(d)
  console.log(`${PARENT} UserRegistry ${w.subregistry} wired ${link(w.wire.hash)}`)
}
const fleet = d.fleet!
const done = (a: FleetEvidence['agents'][string], k: string) => !!a.txs[k]

type Spec = { label: string; prefs: { chainId: number; token: Address }[]; linked: boolean; ownResolver: boolean; prune?: boolean }
const specs: Spec[] = [
  { label: 'iris', prefs: [{ chainId: SEPOLIA.chainId, token: WETH }, { chainId: SEPOLIA.chainId, token: USDC }], linked: true, ownResolver: true },
  { label: 'theo', prefs: [{ chainId: SEPOLIA.chainId, token: USDC }], linked: true, ownResolver: true },
  { label: 'ghost', prefs: [{ chainId: SEPOLIA.chainId, token: WETH }], linked: false, ownResolver: false },
  { label: 'weak', prefs: [{ chainId: SEPOLIA.chainId, token: USDC }], linked: false, ownResolver: false, prune: true },
]

for (const s of specs) {
  const name = `${s.label}.${PARENT}`
  const key = 'FLEET_' + s.label.toUpperCase()
  const agent = wallet(key, true)
  const a = (fleet.agents[s.label] ??= { name, account: agent.account.address, txs: {} })
  const save = async (k: string, hash: Hex) => { a.txs[k] = await ref(hash); saveDeployment(d); console.log(`${name} ${k} ${link(hash)}`) }

  if (s.linked && (await client.getBalance({ address: agent.account.address })) < parseEther('0.004')) {
    const h = await sendTransaction(manager, { to: agent.account.address, value: parseEther('0.01'), account: manager.account, chain: manager.chain })
    await waitForTransactionReceipt(manager, { hash: h }); await save('fund', h)
  }
  let resolver = fleet.resolver
  if (s.ownResolver) {
    if (!a.txs.deployResolver) { const r = await deployResolver(manager); a.txs.deployResolver = { hash: r.hash, block: r.block }; a.resolver = r.resolver; saveDeployment(d) }
    resolver = a.resolver!
  }
  if (!done(a, 'spawn')) { const t = await spawnSubname(manager, { parent: PARENT, subregistry: fleet.subregistry, label: s.label, owner: agent.account.address, resolver }); await save('spawn', t.hash) }

  if (s.linked && !a.agentId) {
    const reg = await registerAgentIdentity(agent, {
      name, description: `Payee agent ${name}. Receives payments in the asset its ENS name publishes (ENSIP-31) and rewrites that preference itself.`,
      services: [{ name: 'web', endpoint: web }, { name: 'MCP', endpoint: web + '/api/mcp', version: '2025-06-18' }],
    })
    a.agentId = reg.agentId.toString(); await save('erc8004Register', reg.register.hash); await save('erc8004Uri', reg.uri.hash)
  }

  if (!done(a, 'records')) {
    const text: Record<string, string> = {
      [AGENT_CONTEXT_KEY]: `Payee agent ${name} in the payable-agents fleet (${agent.account.address}). Accepts USDC payments from AI agents and receives the assets its ENSIP-31 payment-preference record lists, on Ethereum Sepolia.`,
      [agentEndpointKey('web')]: web, [agentEndpointKey('mcp')]: web + '/api/mcp',
    }
    const data: Record<string, Hex> = { [PAYMENT_PREFERENCE_KEY]: encodePaymentPreference(s.prefs) }
    if (s.linked) {
      text[AGENT_ID_KEY] = a.agentId!; text[registrationKey(a.agentId!)] = '1'
      const expiresAt = (await client.getBlock()).timestamp + 180n * 86_400n
      const signature = await agent.signTypedData(consentTypedData({ node: namehash(name), recordsChainId: SEPOLIA.chainId, accountChainId: SEPOLIA.chainId, account: agent.account.address, expiresAt }))
      Object.assign(data, {
        [accountsKey(SEPOLIA.chainId)]: encodeAccounts([agent.account.address]),
        [proofKey(SEPOLIA.chainId, agent.account.address)]: encodeProof(expiresAt, signature),
        [ACCOUNTS_CHAINS_KEY]: encodeChains([SEPOLIA.chainId]),
      })
    }
    await save('records', await setRecords(manager, name, { addr: agent.account.address, text, data }))
  }
  if (s.linked && !done(a, 'grantPreference')) await save('grantPreference', await grantPreferenceRole(manager, name, agent.account.address))
  if (s.linked) { const l = await verifyAgentLink(name, client as any); if (!l.verified) throw new Error(name + ' ENSIP-25: ' + l.reason) }
}

// ghost impersonates maya.eth's agent: it publishes the ENS-side half of maya's ERC-8004 link (agent-id and agent-registration
// for entry ${maya}) but the registry entry claims maya.eth, so the registry-to-ENS direction fails and a payer refuses it.
const ghost = fleet.agents.ghost
const maya = d.agents?.[d.payeeName!]
if (ghost && maya && !ghost.txs.impersonate) {
  const h = await setAgentRecords(manager, ghost.name, { [AGENT_ID_KEY]: maya.agentId, [registrationKey(maya.agentId)]: '1' })
  ghost.txs.impersonate = await ref(h); saveDeployment(d); console.log(`${ghost.name} publishes maya's agent-registration (impersonation) ${link(h)}`)
}

// Prune the weak agent: the manager unregisters the subname, then empties the records the parent's resolver would still answer with.
const weak = fleet.agents.weak
const weakKeys = { textKeys: [AGENT_CONTEXT_KEY, agentEndpointKey('web'), agentEndpointKey('mcp')], dataKeys: [PAYMENT_PREFERENCE_KEY] }
if (weak && !weak.txs.prune) { const t = await pruneSubname(manager, { subregistry: fleet.subregistry, label: 'weak' }); weak.txs.prune = await ref(t.hash); saveDeployment(d); console.log(`weak.${PARENT} pruned ${link(t.hash)}`) }
if (weak && !weak.txs.emptyRecords) { const h = await emptyRecords(manager, weak.name, weakKeys); if (h) { weak.txs.emptyRecords = await ref(h); saveDeployment(d); console.log(`weak.${PARENT} records emptied ${link(h)}`) } }

// Fleet-level ENSIP-26 record on the parent name.
if (!fleet.txs.parentContext) {
  const h = await setAgentRecords(manager, PARENT, { [AGENT_CONTEXT_KEY]: `Payable payee-agent fleet. Each subname is one payee agent: its addr is the account that receives payments, its payment-preference says in which asset, and agent-registration links it to its ERC-8004 entry.`, [agentEndpointKey('web')]: web, [agentEndpointKey('mcp')]: web + '/api/mcp' })
  fleet.txs.parentContext = await ref(h); saveDeployment(d); console.log(`${PARENT} agent records ${link(h)}`)
}

for (const s of specs.filter(x => !x.prune)) {
  const name = `${s.label}.${PARENT}`
  const [pref, rec] = await Promise.all([resolvePreference(name, client as any), resolveAgentRecords(name, client as any)])
  const owned = s.linked ? await resolveOwnedAccounts(name, SEPOLIA.chainId, client as any) : []
  console.log(name, '->', pref.address, pref.preference.status, Object.keys(rec).join(','), s.linked ? 'owned:' + owned.map(o => o.ok).join() : '')
}
if ((await resolvePreference(`weak.${PARENT}`, client as any)).address) throw new Error('weak still resolves after prune')
if ((await subnameStatus(client as any, fleet.subregistry, 'weak')) !== 0) throw new Error('weak label is still registered')
