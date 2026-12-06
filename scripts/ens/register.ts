// Registers the payee name, the malformed-demo name and the payer agent's name on ENSv2 Sepolia.
// Each name gets an ENSv2 PermissionedResolver proxy and an ETH address record. Idempotent: names already
// in deployments/ens.sepolia.json are kept.
import { ENS_V2 } from '../../lib/ens/contracts'
import { findResolver, resolvePreference } from '../../lib/ens/index'
import { deployResolver, registerEthName, setEthAddress } from '../../lib/ens/register'
import type { Wallet } from '../../lib/ens/write'
import { readContract } from 'viem/actions'
import { ethRegistrarAbi } from '../../lib/ens/contracts'
import { addressOf, arg, assertLiveSepolia, client, link, readDeployment, saveDeployment, setEnv, tx, wallet } from './lib'

await assertLiveSepolia()
const payee = wallet('PAYEE')
const agent = wallet('AGENT')
const d = readDeployment()

async function firstAvailable(labels: string[]): Promise<string> {
  for (const l of labels) if (await readContract(client, { address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'isAvailable', args: [l] })) return l
  throw new Error('none available: ' + labels.join(','))
}

async function ensureName(w: Wallet, label: string, owner: `0x${string}`, resolver: `0x${string}`) {
  const reg = await registerEthName(w, { label, owner, resolver })
  console.log(`registered ${reg.name} owner=${owner} resolver=${resolver} ${link(reg.register.hash)}`)
  return reg
}

// Payee: a PermissionedResolver the payee administers, shared by the payee name and the malformed-demo name.
if (!d.payeeName) {
  const r = await deployResolver(payee)
  console.log('payee resolver', r.resolver, link(r.hash))
  const label = arg('--payee') ?? await firstAvailable(['maya', 'nora', 'iris', 'elena', 'priya', 'asha', 'leah', 'tara'])
  const reg = await ensureName(payee, label, payee.account.address, r.resolver)
  const addr = await setEthAddress(payee, reg.name, payee.account.address)
  Object.assign(d, { payeeName: reg.name, payeeAddress: payee.account.address, payeeResolver: r.resolver, payeeAgent: addressOf('PAYEE_AGENT') })
  d.txs.deployPayeeResolver = tx(r); d.txs.registerPayee = tx(reg.register); d.txs.setPayeeAddr = tx(addr)
  saveDeployment(d); setEnv('PAYEE_ENS_NAME', reg.name)
}

if (!d.malformedName) {
  const label = arg('--malformed') ?? await firstAvailable(['omar', 'theo', 'noor', 'lena', 'rhea', 'anya', 'clara', 'amara'])
  const reg = await ensureName(payee, label, payee.account.address, d.payeeResolver!)
  const addr = await setEthAddress(payee, reg.name, payee.account.address)
  d.malformedName = reg.name
  d.txs.registerMalformed = tx(reg.register); d.txs.setMalformedAddr = tx(addr)
  saveDeployment(d)
}

// Payer agent: the payee account pays gas and rent; the agent EOA owns the name and administers its resolver.
if (!d.agentName) {
  const r = await deployResolver(payee, agent.account.address)
  const label = arg('--agent') ?? await firstAvailable(['payable-agent', 'payableagent', 'payable-payer'])
  const reg = await ensureName(payee, label, agent.account.address, r.resolver)
  const addr = await setEthAddress(agent, reg.name, agent.account.address)
  Object.assign(d, { agentName: reg.name, agentResolver: r.resolver })
  d.txs.deployAgentResolver = tx(r); d.txs.registerAgent = tx(reg.register); d.txs.setAgentAddr = tx(addr)
  saveDeployment(d); setEnv('AGENT_ENS_NAME', reg.name)
}

for (const n of [d.payeeName!, d.malformedName!, d.agentName!]) {
  const p = await resolvePreference(n, client as any)
  if (!p.address || !(await findResolver(n, client as any))) throw new Error(n + ' does not resolve')
  console.log(`${n} -> ${p.address} (resolver ${p.resolver})`)
}
