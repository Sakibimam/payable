// ENSv2 Enhanced Access Control: the payee grants its own agent (PAYEE_AGENT) the right to set the
// payment-preference data record and nothing else. The agent then rewrites that record (allowed) and tries to
// set the 'url' text record (denied on-chain, mined as a revert).
import type { Hex } from 'viem'
import { waitForTransactionReceipt, writeContract } from 'viem/actions'
import { SEPOLIA } from '../../lib/config'
import { permissionedResolverAbi } from '../../lib/ens/contracts'
import { dnsEncode, findResolver, readRecord, resolvePreference } from '../../lib/ens/index'
import { grantPreferenceRole, publishPreference } from '../../lib/ens/write'
import { namehash } from 'viem/ens'
import { assertLiveSepolia, client, link, readDeployment, saveDeployment, wallet } from './lib'

await assertLiveSepolia()
const d = readDeployment()
if (!d.payeeName || !d.txs.setPreference) throw new Error('run register.ts and publish-preference.ts first')
const payee = wallet('PAYEE')
const agent = wallet('PAYEE_AGENT')
const name = d.payeeName
const ref = async (hash: Hex) => ({ hash, block: Number((await client.getTransactionReceipt({ hash })).blockNumber) })

const grant = await grantPreferenceRole(payee, name, agent.account.address)
d.txs.grantAgent = await ref(grant)
saveDeployment(d)
console.log(`granted ${agent.account.address} ROLE_SET_DATA on payment-preference only ${link(grant)}`)

const entries = [
  { chainId: SEPOLIA.chainId, token: SEPOLIA.tokens.WETH.address },
  { chainId: SEPOLIA.chainId, token: SEPOLIA.tokens.USDC.address },
]
const update = await publishPreference(agent, name, entries)
const ur = await client.getTransactionReceipt({ hash: update })
if (ur.from.toLowerCase() !== agent.account.address.toLowerCase()) throw new Error('agentUpdate not sent by the payee agent')
const p = await resolvePreference(name, client as any)
if (p.preference.status !== 'valid' || p.preference.entries[0]?.token !== SEPOLIA.tokens.WETH.address.toLowerCase() || p.preference.entries[1]?.token !== SEPOLIA.tokens.USDC.address.toLowerCase())
  throw new Error('record after agent update is not WETH then USDC')
d.txs.agentUpdate = { hash: update, block: Number(ur.blockNumber) }
saveDeployment(d)
console.log(`payee agent rewrote payment-preference ${link(update)}`)

// Same agent, a record it was not granted: explicit gas skips estimation so the attempt is mined and reverts.
const resolver = (await findResolver(name, client as any))!
const before = await readRecord(client, resolver, name, 'text', [namehash(name), 'url'])
const denied = await writeContract(agent, {
  address: resolver, abi: permissionedResolverAbi, functionName: 'setText',
  args: [dnsEncode(name), 'url', 'https://' + name], gas: 120_000n, account: agent.account, chain: agent.chain,
})
const dr = await waitForTransactionReceipt(agent, { hash: denied })
if (dr.status !== 'reverted') throw new Error('agent setText on url was NOT rejected: ' + denied)
if (dr.gasUsed >= 120_000n) throw new Error('agentDenied ran out of gas instead of failing the role check')
if ((await readRecord(client, resolver, name, 'text', [namehash(name), 'url'])) !== before) throw new Error('url record changed')
d.txs.agentDenied = { hash: denied, block: Number(dr.blockNumber) }
saveDeployment(d)
console.log(`payee agent setText('url') reverted on-chain as expected ${link(denied)}`)
