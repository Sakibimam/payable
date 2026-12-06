import {
  encodeFunctionData, keccak256, stringToHex, type Account, type Address, type Chain, type Client, type Hex,
  type PublicClient, type Transport, type WalletClient,
} from 'viem'
import { readContract, waitForTransactionReceipt, writeContract } from 'viem/actions'
import { normalize } from 'viem/ens'
import { PAYMENT_PREFERENCE_KEY } from '../config'
import { encodePaymentPreference } from '../ensip31'
import { dnsEncode, findResolver, readRecord, resolvePreference } from './index'
import { permissionedResolverAbi, ROLE_SET_DATA } from './contracts'
import { namehash } from 'viem/ens'

export type Wallet = WalletClient<Transport, Chain, Account>

const pub = (w: Client) => w as unknown as PublicClient

/** Sends a contract write, waits for the receipt and throws unless it succeeded. */
export async function send(wallet: Wallet, req: { address: Address; abi: readonly unknown[]; functionName: string; args: readonly unknown[]; gas?: bigint }): Promise<{ hash: Hex; block: number }> {
  const hash = await writeContract(wallet, { ...req, account: wallet.account, chain: wallet.chain } as any)
  const r = await waitForTransactionReceipt(wallet, { hash })
  if (r.status !== 'success') throw new Error(`${req.functionName} reverted in ${hash}`)
  return { hash, block: Number(r.blockNumber) }
}

/** Polls until check() is true (load-balanced RPCs can serve a block behind the receipt). */
export async function until(what: string, check: () => Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms
  for (;;) {
    if (await check()) return
    if (Date.now() > end) throw new Error('post-condition failed: ' + what)
    await new Promise(r => setTimeout(r, 2000))
  }
}

async function resolverOf(wallet: Wallet, name: string): Promise<Address> {
  const r = await findResolver(name, pub(wallet))
  if (!r) throw new Error(`${name} has no resolver on ENSv2`)
  return r
}

/** Writes raw bytes to an ENSIP-24 data record on the name's PermissionedResolver and waits until it reads back. */
export async function setDataRecord(wallet: Wallet, name: string, key: string, value: Hex): Promise<Hex> {
  const norm = normalize(name)
  const resolver = await resolverOf(wallet, norm)
  const { hash } = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'setData', args: [dnsEncode(norm), key, value] })
  await until(`${key} on ${norm} = ${value}`, async () =>
    (await readRecord(wallet, resolver, norm, 'data', [namehash(norm), key])).toLowerCase() === value.toLowerCase())
  return hash
}

/** Publishes an ENSIP-31 payment-preference record (ERC-7930 entries, in preference order). */
export async function publishPreference(wallet: Wallet, name: string, entries: { chainId: number; token: Address | null }[]): Promise<Hex> {
  if (!entries.length) throw new Error('no entries')
  const value = encodePaymentPreference(entries)
  const hash = await setDataRecord(wallet, name, PAYMENT_PREFERENCE_KEY, value)
  await until('payment-preference resolves valid through the Universal Resolver', async () => {
    const p = await resolvePreference(name, pub(wallet))
    return p.preference.status === 'valid' && p.raw?.toLowerCase() === value.toLowerCase()
  })
  return hash
}

export const preferenceResource = BigInt(keccak256(stringToHex(PAYMENT_PREFERENCE_KEY)))

/**
 * ENSv2 Enhanced Access Control: grants agent ROLE_SET_DATA on the 'payment-preference' key only
 * (grantSetterRoles scopes the role to that one setter argument; no root role, no other key).
 */
export async function grantPreferenceRole(wallet: Wallet, name: string, agent: Address): Promise<Hex> {
  const resolver = await resolverOf(wallet, name)
  const setter = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: ['0x00', PAYMENT_PREFERENCE_KEY, '0x'] })
  const { hash } = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'grantSetterRoles', args: [setter, agent] })
  await until('agent holds ROLE_SET_DATA on payment-preference and no root role', async () => {
    const [scoped, root] = await Promise.all([
      readContract(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [preferenceResource, ROLE_SET_DATA, agent] }),
      readContract(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'hasRootRoles', args: [ROLE_SET_DATA, agent] }),
    ])
    return scoped && !root
  })
  return hash
}

/** Sets ENSIP-24 data records in one multicall and waits until each reads back. */
export async function setDataRecords(wallet: Wallet, name: string, records: Record<string, Hex>): Promise<Hex> {
  const norm = normalize(name)
  const resolver = await resolverOf(wallet, norm)
  const dns = dnsEncode(norm)
  const calls = Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: [dns, k, v] }))
  if (!calls.length) throw new Error('no records')
  const { hash } = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] })
  await until('data records read back', async () => {
    const got = await Promise.all(Object.keys(records).map(k => readRecord(wallet, resolver, norm, 'data', [namehash(norm), k])))
    return Object.values(records).every((v, i) => String(got[i]).toLowerCase() === v.toLowerCase())
  })
  return hash
}

/** One multicall of any records on a name (addr, text, data); every record is read back before it returns. */
export async function setRecords(wallet: Wallet, name: string, r: { addr?: Address; text?: Record<string, string>; data?: Record<string, Hex> }): Promise<Hex> {
  const norm = normalize(name)
  const resolver = await resolverOf(wallet, norm)
  const dns = dnsEncode(norm)
  const calls = [
    ...(r.addr ? [encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setAddress', args: [dns, 60n, r.addr] })] : []),
    ...Object.entries(r.text ?? {}).map(([k, v]) => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dns, k, v] })),
    ...Object.entries(r.data ?? {}).map(([k, v]) => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: [dns, k, v] })),
  ]
  if (!calls.length) throw new Error('no records')
  const { hash } = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] })
  const node = namehash(norm)
  await until('records read back on ' + norm, async () => {
    const [a, t, d] = await Promise.all([
      r.addr ? readRecord(wallet, resolver, norm, 'addr', [node]) : null,
      Promise.all(Object.keys(r.text ?? {}).map(k => readRecord(wallet, resolver, norm, 'text', [node, k]))),
      Promise.all(Object.keys(r.data ?? {}).map(k => readRecord(wallet, resolver, norm, 'data', [node, k]))),
    ])
    return (!r.addr || a.toLowerCase() === r.addr.toLowerCase())
      && Object.values(r.text ?? {}).every((v, i) => t[i] === v)
      && Object.values(r.data ?? {}).every((v, i) => String(d[i]).toLowerCase() === v.toLowerCase())
  })
  return hash
}

/** Sets text records (ENSIP-26 agent-context, agent-endpoint[...]) in one multicall and waits until each reads back. */
export async function setAgentRecords(wallet: Wallet, name: string, records: Record<string, string>): Promise<Hex> {
  const norm = normalize(name)
  const resolver = await resolverOf(wallet, norm)
  const dns = dnsEncode(norm)
  const calls = Object.entries(records).map(([k, v]) => encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dns, k, v] }))
  if (!calls.length) throw new Error('no records')
  const { hash } = await send(wallet, { address: resolver, abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] })
  await until('agent records read back', async () => {
    const got = await Promise.all(Object.keys(records).map(k => readRecord(wallet, resolver, norm, 'text', [namehash(norm), k])))
    return Object.values(records).every((v, i) => got[i] === v)
  })
  return hash
}
