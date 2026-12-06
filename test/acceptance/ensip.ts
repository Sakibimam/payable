// ENS prize acceptance: ENSIP-25 gate, self-updating ENSIP-31 preference, ENSv2 agent fleet with ENSIP-26 and ENSIP-28.
// Every check reads live Sepolia / the live HTTPS endpoint, and each feature has a negative case that must come out red.
import { readFileSync } from 'node:fs'
import { createPublicClient, http, type Address, type PublicClient } from 'viem'
import { readContract } from 'viem/actions'
import { DEPLOYMENT_FILES, SEPOLIA, type EnsDeployment, type LedgerEntry } from '../../lib/config.ts'
import { planPayment } from '../../lib/agent/index.ts'
import { findResolver, resolveAgentRecords, resolvePreference, resolveText } from '../../lib/ens/index.ts'
import { AGENT_ID_KEY, identityRegistryAbi, IDENTITY_REGISTRY, registrationKey, verifyAgentLink } from '../../lib/ens/ensip25.ts'
import { PAYMENT_TARGET_KEY, decideEntries, parseTarget } from '../../lib/ens/prefs-agent.ts'
import { checkProof, proofKey, resolveOwnedAccounts } from '../../lib/ens/ensip28.ts'
import { permissionedResolverAbi, ROLE_SET_DATA } from '../../lib/ens/contracts.ts'
import { preferenceResource } from '../../lib/ens/write.ts'
import { erc20Abi } from 'viem'
import { subnameStatus } from '../../lib/ens/fleet.ts'

const fail = (m: string): never => { console.error('ensip acceptance FAILED:', m); process.exit(1) }
const lc = (s?: string | null) => (s ?? '').toLowerCase()
const d = JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment
const ledger = readFileSync('ledger/payments.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l) as LedgerEntry)
const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) }) as PublicClient
const ok = async (label: string, hash: string) => { if ((await c.getTransactionReceipt({ hash: hash as any })).status !== 'success') fail('tx not successful: ' + label) }

// 1. ENSIP-25: both directions, read from the registry and the name
for (const n of [d.payeeName, d.malformedName]) {
  const a = d.agents?.[n]; if (!a) fail('no ERC-8004 evidence for ' + n)
  const l = await verifyAgentLink(n, c)
  if (!l.verified || l.agentId !== a!.agentId || !l.registryClaimsName || !l.nameAttestsEntry) fail(n + ' does not verify both ways: ' + l.reason)
  if (lc(await resolveText(n, registrationKey(a!.agentId), c)) !== '1') fail(n + ' agent-registration record is not 1')
  if (!(await resolveText(n, AGENT_ID_KEY, c))) fail(n + ' has no agent-id')
  for (const k of ['register', 'uri', 'link'] as const) await ok(n + ' ' + k, a![k].hash)
}
const impostor = 'ghost.' + (d.fleet?.parent ?? 'payable-agents.eth')
const gl = await verifyAgentLink(impostor, c)
if (gl.verified) fail('impostor passes the ENSIP-25 check')
if (!gl.nameAttestsEntry || gl.registryClaimsName) fail('impostor should attest the entry on the ENS side only, got ' + JSON.stringify(gl))
const refused = await planPayment({ name: impostor, amount: '1', token: 'USDC' }, c)
if (refused.mode !== 'refused' || !/ENSIP-25/.test(refused.reason ?? '')) fail('payer did not refuse the impostor: ' + refused.mode + ' ' + refused.reason)
const refusedNoLink = await planPayment({ name: 'payable-agent.eth', amount: '1', token: 'USDC' }, c)
if (refusedNoLink.mode !== 'refused') fail('payer pays a name with no ENSIP-25 link')
if ((await planPayment({ name: d.payeeName, amount: '1', token: 'USDC' }, c)).mode === 'refused') fail('payer refuses the verified payee')
if (!ledger.some(e => e.kind === 'rejected' && e.name === impostor)) fail('no ledgered refusal of ' + impostor)
// the registry entry is not the impostor's: same entry id, but the registry names maya
const claim = await readContract(c, { address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName: 'getMetadata', args: [BigInt(d.agents![d.payeeName].agentId), 'ens'] })
if (Buffer.from(claim.slice(2), 'hex').toString() !== d.payeeName) fail('registry entry does not claim the payee name')

// 2. self-updating preference: the payee agent wrote the record, the record follows live state, the next payment followed it
const pa = d.preferenceAgent ?? {}
const updates = Object.values(pa)
if (updates.length < 2) fail('need the payee agent to have rewritten the record at least twice (to USDC and back)')
for (const u of updates) { const r = await c.getTransactionReceipt({ hash: u.hash }); if (r.status !== 'success' || lc(r.from) !== lc(d.payeeAgent)) fail('preference update not sent by the payee agent ' + u.hash) }
const rec = await resolvePreference(d.payeeName, c)
const target = parseTarget(await resolveText(d.payeeName, PAYMENT_TARGET_KEY, c)) ?? fail('payee publishes no payment-target goal')
if (rec.preference.status !== 'valid') fail('payee record is not valid')
const bal = await readContract(c, { address: SEPOLIA.tokens.WETH.address, abi: erc20Abi, functionName: 'balanceOf', args: [rec.address!] })
const want = decideEntries(bal, target).map(e => lc(e.token)).join()
const have = rec.preference.status === 'valid' ? rec.preference.entries.map(e => lc(e.token)).join() : ''
if (want !== have) fail(`record ${have} does not follow live state (balance ${bal}, goal ${target}) -> ${want}`)
const firstUpdate = await c.getTransactionReceipt({ hash: updates[0].hash })
const after = ledger.filter(e => e.kind === 'pay' && e.status === 'settled' && e.name === d.payeeName && e.block! > Number(firstUpdate.blockNumber))
const before = ledger.filter(e => e.kind === 'pay' && e.status === 'settled' && e.name === d.payeeName && e.block! < Number(firstUpdate.blockNumber))
if (!before.some(e => lc(e.tokenOut) === lc(SEPOLIA.tokens.WETH.address))) fail('no WETH payment before the agent switched the record')
if (!after.some(e => lc(e.tokenOut) === lc(SEPOLIA.tokens.USDC.address))) fail('no USDC payment after the agent switched the record')
for (const e of after.filter(e => lc(e.tokenOut) === lc(SEPOLIA.tokens.USDC.address))) if (!lc(e.recordRaw).includes(lc(SEPOLIA.tokens.USDC.address).slice(2))) fail('payment did not read the new record')
// agent scope: payment-preference only
const resolver = (await findResolver(d.payeeName, c))!
if (!(await readContract(c, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [preferenceResource, ROLE_SET_DATA, d.payeeAgent as Address] }))) fail('payee agent lost its grant')
if (await readContract(c, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRootRoles', args: [ROLE_SET_DATA, d.payeeAgent as Address] })) fail('payee agent holds a root role')

// 3. fleet subtree
const f = d.fleet; if (!f) fail('no fleet evidence')
for (const [k, t] of Object.entries(f!.txs)) await ok('fleet ' + k, t.hash)
const parentOwnerResolver = await findResolver(f!.parent, c)
if (!parentOwnerResolver) fail(f!.parent + ' does not resolve')
for (const label of ['iris', 'theo']) {
  const a = f!.agents[label]; if (!a) fail('no fleet agent ' + label)
  const n = a.name
  if (n !== label + '.' + f!.parent) fail(n + ' is not a subname of ' + f!.parent)
  for (const [k, t] of Object.entries(a.txs)) await ok(n + ' ' + k, t.hash)
  const p = await resolvePreference(n, c)
  if (lc(p.address) !== lc(a.account) || p.preference.status !== 'valid') fail(n + ' addr/preference wrong')
  const r = await resolveAgentRecords(n, c)
  if (!r['agent-context'] || !/^https:\/\//.test(r['agent-endpoint[web]'] ?? '') || !/^https:\/\//.test(r['agent-endpoint[mcp]'] ?? '')) fail(n + ' ENSIP-26 records incomplete: ' + JSON.stringify(Object.keys(r)))
  if (!(await verifyAgentLink(n, c)).verified) fail(n + ' ENSIP-25 link does not verify')
  const owned = await resolveOwnedAccounts(n, SEPOLIA.chainId, c)
  if (owned.length !== 1 || !owned[0].ok || lc(owned[0].account) !== lc(a.account)) fail(n + ' ENSIP-28 account does not verify: ' + JSON.stringify(owned))
  // agent grant is scoped to its own resolver
  const own = (await findResolver(n, c))!
  if (!(await readContract(c, { address: own, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [preferenceResource, ROLE_SET_DATA, a.account] }))) fail(n + ' agent has no payment-preference grant')
  if (await readContract(c, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [preferenceResource, ROLE_SET_DATA, a.account] })) fail(n + ' agent holds a grant on another name resolver')
}
// ENSIP-28 negative cases against a real consent: the same signature does not vouch for another account or another name
{
  const a = f!.agents.iris, p = await resolvePreference(a.name, c)
  const resolverAddr = (await findResolver(a.name, c))!
  const { readRecord } = await import('../../lib/ens/index.ts')
  const rawProof = await readRecord(c, resolverAddr, a.name, 'data', [p.node, proofKey(SEPOLIA.chainId, a.account)]) as `0x${string}`
  const now = (await c.getBlock()).timestamp
  const base = { node: p.node, recordsChainId: SEPOLIA.chainId, accountChainId: SEPOLIA.chainId, account: a.account, proof: rawProof, now, hasCode: false }
  if (!(await checkProof(base)).ok) fail('live consent does not verify')
  if ((await checkProof({ ...base, account: f!.agents.theo.account })).ok) fail('iris consent accepted for theo account')
  if ((await checkProof({ ...base, node: (await resolvePreference(f!.agents.theo.name, c)).node })).ok) fail('iris consent accepted for another name')
  if ((await checkProof({ ...base, now: now + 400n * 86_400n })).ok) fail('expired consent accepted')
}
if ((await resolveOwnedAccounts(impostor, SEPOLIA.chainId, c)).length) fail('ghost lists owned accounts')
const owner = await resolveOwnedAccounts(d.agentName, SEPOLIA.chainId, c)
if (owner.length !== 1 || !owner[0].ok) fail('payer agent ENSIP-28 account does not verify')
if ((await subnameStatus(c, f!.subregistry, 'weak')) !== 0) fail('pruned agent label is still registered')
if ((await resolvePreference('weak.' + f!.parent, c)).address) fail('pruned agent still resolves to an account')
if ((await subnameStatus(c, f!.subregistry, 'iris')) !== 2) fail('live agent label is not registered (the prune check cannot fail)')
if (!f!.agents.weak?.txs.prune || !f!.agents.weak.txs.emptyRecords) fail('no prune evidence')
// the endpoint named in ENSIP-26 answers
const mcp = (await resolveAgentRecords(f!.agents.iris.name, c))['agent-endpoint[mcp]']
const init = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'acceptance', version: '1' } } }) }).then(r => r.json()) as any
if (init?.result?.serverInfo?.name !== 'payable') fail('agent-endpoint[mcp] does not answer as the payable MCP server: ' + mcp)
const tools = await fetch(mcp, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) }).then(r => r.json()) as any
if (!tools?.result?.tools?.some((t: any) => t.name === 'quote_payment')) fail('MCP endpoint lists no quote_payment tool')
// a payment lands on a fleet agent following its own record
for (const label of ['iris', 'theo']) {
  const e = ledger.find(x => x.kind === 'pay' && x.status === 'settled' && x.name === f!.agents[label].name)
  if (!e?.txHash) fail('no settled payment to ' + f!.agents[label].name)
}
console.log('ensip acceptance ok: agents', Object.values(d.agents!).map(a => a.agentId).join(','), '| preference updates', updates.length, '| fleet', Object.keys(f!.agents).join(','))
