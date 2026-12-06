// An agent fleet as an ENSv2 subtree: a parent .eth name points at its own UserRegistry (deployed through the
// VerifiableFactory), the manager registers one subname per agent in it, and unregisters the weak ones.
import { encodeFunctionData, keccak256, parseAbi, parseEventLogs, stringToHex, type Address, type Hex, type PublicClient } from 'viem'
import { getTransactionReceipt, readContract } from 'viem/actions'
import { ENS_V2, permissionedResolverAbi, verifiableFactoryAbi } from './contracts'
import { dnsEncode, findResolver, resolvePreference } from './index'
import { send, until, type Wallet } from './write'

// RegistryRolesLib nybbles (contracts-v2): admin roles are the role shifted 128 bits.
export const REG_ROLE = {
  registrar: 1n << 0n, unregister: 1n << 12n, renew: 1n << 16n, setSubregistry: 1n << 20n, setResolver: 1n << 24n,
} as const
const admin = (r: bigint) => r << 128n
export const MANAGER_ROLES = REG_ROLE.registrar | admin(REG_ROLE.registrar) | REG_ROLE.unregister | admin(REG_ROLE.unregister) | REG_ROLE.renew | admin(REG_ROLE.renew)
export const AGENT_ROLES = REG_ROLE.setResolver | admin(REG_ROLE.setResolver) // an agent owns its subname and may repoint its resolver

export const ensUserRegistryImpl = '0x0822d199699f0a9D378617817a1439663234a126' as Address // @ensdomains/ensjs 5.4.0 address book, Sepolia

export const registryAbi = parseAbi([
  'function setSubregistry(uint256 anyId, address registry)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function unregister(uint256 anyId)',
  'function getSubregistry(string label) view returns (address)',
  'function getExpiry(uint256 anyId) view returns (uint64)',
  'function getStatus(uint256 anyId) view returns (uint8)',
  'function initialize((address account, uint256 roleBitmap)[] grants)',
])

export const labelId = (label: string): bigint => BigInt(keccak256(stringToHex(label)))

/** Deploys the parent's UserRegistry through the VerifiableFactory and wires it as the parent .eth name's subregistry. */
export async function wireFleetRegistry(manager: Wallet, label: string): Promise<{ subregistry: Address; deploy: { hash: Hex; block: number }; wire: { hash: Hex; block: number } }> {
  const init = encodeFunctionData({ abi: registryAbi, functionName: 'initialize', args: [[{ account: manager.account.address, roleBitmap: MANAGER_ROLES }]] })
  const deploy = await send(manager, { address: ENS_V2.verifiableFactory, abi: verifiableFactoryAbi, functionName: 'deployProxy', args: [ensUserRegistryImpl, BigInt(keccak256(stringToHex(label + ':' + Date.now()))), init] })
  const receipt = await getTransactionReceipt(manager, { hash: deploy.hash })
  const [ev] = parseEventLogs({ abi: verifiableFactoryAbi, eventName: 'ProxyDeployed', logs: receipt.logs })
  if (!ev) throw new Error('no ProxyDeployed event')
  const subregistry = ev.args.proxyAddress
  const wire = await send(manager, { address: ENS_V2.registry, abi: registryAbi, functionName: 'setSubregistry', args: [labelId(label), subregistry] })
  await until(label + '.eth points at its UserRegistry', async () =>
    (await readContract(manager, { address: ENS_V2.registry, abi: registryAbi, functionName: 'getSubregistry', args: [label] })).toLowerCase() === subregistry.toLowerCase())
  return { subregistry, deploy, wire }
}

/** Spawns label.parent.eth in the parent's UserRegistry and waits until it resolves to the resolver through the Universal Resolver. */
export async function spawnSubname(manager: Wallet, p: { parent: string; subregistry: Address; label: string; owner: Address; resolver: Address }): Promise<{ name: string; hash: Hex; block: number }> {
  const parentLabel = p.parent.replace(/\.eth$/, '')
  const expiry = await readContract(manager, { address: ENS_V2.registry, abi: registryAbi, functionName: 'getExpiry', args: [labelId(parentLabel)] })
  const tx = await send(manager, { address: p.subregistry, abi: registryAbi, functionName: 'register', args: [p.label, p.owner, '0x0000000000000000000000000000000000000000', p.resolver, AGENT_ROLES, expiry] })
  const name = `${p.label}.${p.parent}`
  await until(name + ' resolves to the fleet resolver', async () => (await findResolver(name, manager as any))?.toLowerCase() === p.resolver.toLowerCase())
  return { name, ...tx }
}

/** Registry status of a label: 0 available, 1 reserved, 2 registered. */
export const subnameStatus = (c: Wallet | PublicClient, subregistry: Address, label: string) =>
  readContract(c as any, { address: subregistry, abi: registryAbi, functionName: 'getStatus', args: [labelId(label)] }) as Promise<number>

/**
 * Empties a name's records on its resolver. A name under a parent falls back to the parent's resolver, so records left behind
 * would keep answering after the subname is gone.
 */
export async function emptyRecords(manager: Wallet, name: string, p: { textKeys: string[]; dataKeys: string[] }): Promise<Hex | null> {
  const resolver = await findResolver(name, manager as any)
  if (!resolver || !(await resolvePreference(name, manager as any)).address) return null
  const dns = dnsEncode(name)
  const calls = [
    encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setAddress', args: [dns, 60n, '0x'] }),
    ...p.textKeys.map(k => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dns, k, ''] })),
    ...p.dataKeys.map(k => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: [dns, k, '0x'] })),
  ]
  const { hash } = await send(manager, { address: resolver, abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] })
  await until(name + ' records are empty', async () => (await resolvePreference(name, manager as any)).address === null)
  return hash
}

/** Prunes a weak agent: the manager unregisters the subname (root ROLE_UNREGISTER) and the label is available again. */
export async function pruneSubname(manager: Wallet, p: { subregistry: Address; label: string }): Promise<{ hash: Hex; block: number }> {
  const tx = await send(manager, { address: p.subregistry, abi: registryAbi, functionName: 'unregister', args: [labelId(p.label)] })
  await until(p.label + ' label is available again', async () => (await subnameStatus(manager, p.subregistry, p.label)) === 0)
  return tx
}
