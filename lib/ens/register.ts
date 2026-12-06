import { bytesToHex, encodeFunctionData, keccak256, encodeAbiParameters, parseEventLogs, zeroAddress, zeroHash, type Address, type Hex } from 'viem'
import { getBlock, getTransactionReceipt, readContract } from 'viem/actions'
import { namehash } from 'viem/ens'
import { ENS_V2, erc20Abi, ethRegistrarAbi, permissionedResolverAbi, RESOLVER_ALL_ROLES, verifiableFactoryAbi } from './contracts'
import { dnsEncode, findResolver, readRecord } from './index'
import { send, until, type Wallet } from './write'

const rand32 = (): Hex => bytesToHex(crypto.getRandomValues(new Uint8Array(32)))

/** Deploys a PermissionedResolver proxy (ENSv2 VerifiableFactory) with every role granted to admin. */
export async function deployResolver(wallet: Wallet, admin: Address = wallet.account.address): Promise<{ resolver: Address; hash: Hex; block: number }> {
  const init = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'initialize', args: [[{ account: admin, roleBitmap: RESOLVER_ALL_ROLES }], []] })
  const salt = BigInt(rand32())
  const tx = await send(wallet, { address: ENS_V2.verifiableFactory, abi: verifiableFactoryAbi, functionName: 'deployProxy', args: [ENS_V2.permissionedResolverImpl, salt, init] })
  const receipt = await getTransactionReceipt(wallet, { hash: tx.hash })
  const [ev] = parseEventLogs({ abi: verifiableFactoryAbi, eventName: 'ProxyDeployed', logs: receipt.logs })
  if (!ev) throw new Error('no ProxyDeployed event')
  const resolver = ev.args.proxyAddress
  await until('admin holds every resolver role', () =>
    readContract(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRootRoles', args: [RESOLVER_ALL_ROLES, admin] }))
  return { resolver, ...tx }
}

export type Registration = { name: string; owner: Address; resolver: Address; commit: { hash: Hex; block: number }; register: { hash: Hex; block: number } }

/**
 * Registers label.eth on the ENSv2 ETHRegistrar (commit, wait MIN_COMMITMENT_AGE, register) with the given resolver,
 * paying in the registrar's Sepolia USDC. waitSeconds lets a local fork fast-forward instead of sleeping.
 */
export async function registerEthName(wallet: Wallet, p: {
  label: string; owner: Address; resolver: Address; duration?: bigint; waitSeconds?: (s: number) => Promise<void>
}): Promise<Registration> {
  const name = p.label + '.eth'
  const duration = p.duration ?? 365n * 86400n
  const me = wallet.account.address
  if (!(await readContract(wallet, { address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'isAvailable', args: [p.label] })))
    throw new Error(name + ' is not available')
  const [base, premium] = await readContract(wallet, { address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'getRegisterPrice', args: [p.label, duration, ENS_V2.usdc] })
  const price = base + premium
  const bal = await readContract(wallet, { address: ENS_V2.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [me] })
  // ponytail: the registrar's Sepolia USDC is an open-mint test token; mainnet would need real USDC here.
  if (bal < price) await send(wallet, { address: ENS_V2.usdc, abi: erc20Abi, functionName: 'mint', args: [me, price - bal] })
  if ((await readContract(wallet, { address: ENS_V2.usdc, abi: erc20Abi, functionName: 'allowance', args: [me, ENS_V2.ethRegistrar] })) < price)
    await send(wallet, { address: ENS_V2.usdc, abi: erc20Abi, functionName: 'approve', args: [ENS_V2.ethRegistrar, price] })

  const secret = rand32()
  const commitment = keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'address' }, { type: 'bytes32' }, { type: 'address' }, { type: 'address' }, { type: 'uint64' }, { type: 'bytes32' }],
    [p.label, p.owner, secret, zeroAddress, p.resolver, duration, zeroHash],
  ))
  const commit = await send(wallet, { address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'commit', args: [commitment] })
  const minAge = Number(await readContract(wallet, { address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'MIN_COMMITMENT_AGE' }))
  const committedAt = Number((await getBlock(wallet, { blockNumber: BigInt(commit.block) })).timestamp)
  await (p.waitSeconds ?? (s => new Promise(r => setTimeout(r, s * 1000))))(minAge + 2)
  await until('commitment matured', async () => Number((await getBlock(wallet)).timestamp) > committedAt + minAge, 120_000)
  const register = await send(wallet, {
    address: ENS_V2.ethRegistrar, abi: ethRegistrarAbi, functionName: 'register',
    args: [p.label, p.owner, secret, zeroAddress, p.resolver, duration, ENS_V2.usdc, zeroHash],
  })
  await until(name + ' resolver set in the ENSv2 registry', async () =>
    (await findResolver(name, wallet as any))?.toLowerCase() === p.resolver.toLowerCase())
  return { name, owner: p.owner, resolver: p.resolver, commit, register }
}

/** Sets the ETH (coin type 60) address record and waits until it reads back. */
export async function setEthAddress(wallet: Wallet, name: string, address: Address): Promise<{ hash: Hex; block: number }> {
  const resolver = await findResolver(name, wallet as any)
  if (!resolver) throw new Error(name + ' has no resolver')
  const tx = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'setAddress', args: [dnsEncode(name), 60n, address] })
  await until('addr record', async () => (await readRecord(wallet, resolver, name, 'addr', [namehash(name)])).toLowerCase() === address.toLowerCase())
  return tx
}
