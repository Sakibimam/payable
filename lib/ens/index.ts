import {
  BaseError, bytesToHex, ContractFunctionRevertedError, type Client, createPublicClient, decodeFunctionResult, encodeFunctionData, http,
  zeroAddress, type Address, type Hex, type PublicClient,
} from 'viem'
import { namehash, normalize, packetToBytes } from 'viem/ens'
import { SEPOLIA, PAYMENT_PREFERENCE_KEY, AGENT_CONTEXT_KEY, agentEndpointKey } from '../config'
import { parsePaymentPreference, type PaymentPreference } from '../ensip31'
import { ENS_V2, profileAbi, universalResolverAbi } from './contracts'

export { ENS_V2 } from './contracts'

export type ResolvedPreference = {
  name: string
  node: Hex
  resolver: Address | null
  address: Address | null
  raw: Hex | null
  preference: PaymentPreference
}

export const dnsEncode = (name: string): Hex => bytesToHex(packetToBytes(name))

export function sepoliaClient(rpcUrl?: string): PublicClient {
  const env = typeof process !== 'undefined' ? process.env?.SEPOLIA_RPC_URL : undefined
  return createPublicClient({ chain: SEPOLIA.chain, transport: http(rpcUrl ?? env ?? SEPOLIA.rpcUrl) }) as PublicClient
}

function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined
  const r = e.walk(x => x instanceof ContractFunctionRevertedError)
  return r instanceof ContractFunctionRevertedError ? r.data?.errorName : undefined
}

/** The resolver ENSv2 serves for a name (registry walk inside the Universal Resolver), or null when none is set. */
export async function findResolver(name: string, client: PublicClient = sepoliaClient()): Promise<Address | null> {
  const [resolver] = await client.readContract({
    address: ENS_V2.universalResolver, abi: universalResolverAbi, functionName: 'findResolver', args: [dnsEncode(normalize(name))],
  })
  return resolver === zeroAddress ? null : resolver
}

const extendedResolverAbi = [{ type: 'function', name: 'resolve', stateMutability: 'view', inputs: [{ type: 'bytes' }, { type: 'bytes' }], outputs: [{ type: 'bytes' }] }] as const

/** Reads one profile record straight from a resolver (ENSv2 PermissionedResolver answers through ENSIP-10 resolve). */
export async function readRecord(client: Client, resolver: Address, name: string, functionName: 'data' | 'addr' | 'text', args: readonly unknown[]): Promise<any> {
  const call = encodeFunctionData({ abi: profileAbi, functionName, args } as any)
  const out = await (client as PublicClient).readContract({ address: resolver, abi: extendedResolverAbi, functionName: 'resolve', args: [dnsEncode(normalize(name)), call] })
  return decodeFunctionResult({ abi: profileAbi, functionName, data: out } as any)
}

/** One profile call through the Universal Resolver. Returns null for a name without a resolver. */
async function urCall<F extends 'data' | 'addr' | 'text'>(
  client: PublicClient, name: string, functionName: F, args: readonly unknown[],
): Promise<{ value: unknown; resolver: Address } | null> {
  const call = encodeFunctionData({ abi: profileAbi, functionName, args } as any)
  try {
    const [result, resolver] = await client.readContract({
      address: ENS_V2.universalResolver, abi: universalResolverAbi, functionName: 'resolve', args: [dnsEncode(name), call],
    })
    return { value: decodeFunctionResult({ abi: profileAbi, functionName, data: result } as any), resolver }
  } catch (e) {
    const n = revertName(e)
    if (n === 'ResolverNotFound' || n === 'ResolverNotContract' || n === 'UnsupportedResolverProfile') return null
    throw e
  }
}

/**
 * Reads the ENSIP-24 data record 'payment-preference' (ENSIP-31) and the ETH address record of a name,
 * live from ENSv2 on Sepolia via the Universal Resolver, and parses the record spec-exactly.
 */
export async function resolvePreference(name: string, client: PublicClient = sepoliaClient()): Promise<{
  name: string; node: Hex; resolver: Address | null; address: Address | null; raw: Hex | null; preference: PaymentPreference
}> {
  const norm = normalize(name)
  const node = namehash(norm)
  const [data, addr] = await Promise.all([
    urCall(client, norm, 'data', [node, PAYMENT_PREFERENCE_KEY]),
    urCall(client, norm, 'addr', [node]),
  ])
  const raw = data && data.value !== '0x' ? (data.value as Hex) : null
  const address = addr && addr.value !== zeroAddress ? (addr.value as Address) : null
  return { name: norm, node, resolver: data?.resolver ?? addr?.resolver ?? null, address, raw, preference: parsePaymentPreference(raw) }
}

/** One ENS text record through the Universal Resolver; '' when the name, resolver or record is absent. */
export async function resolveText(name: string, key: string, client: PublicClient = sepoliaClient()): Promise<string> {
  const norm = normalize(name)
  const r = await urCall(client, norm, 'text', [namehash(norm), key])
  return (r?.value as string | undefined) ?? ''
}

export const AGENT_RECORD_KEYS = [AGENT_CONTEXT_KEY, agentEndpointKey('mcp'), agentEndpointKey('web')] as const

/** ENSIP-26 agent records (agent-context, agent-endpoint[mcp], agent-endpoint[web]); keys without a value are omitted. */
export async function resolveAgentRecords(name: string, client: PublicClient = sepoliaClient()): Promise<Record<string, string>> {
  const norm = normalize(name)
  const node = namehash(norm)
  const values = await Promise.all(AGENT_RECORD_KEYS.map(k => urCall(client, norm, 'text', [node, k])))
  const out: Record<string, string> = {}
  AGENT_RECORD_KEYS.forEach((k, i) => { const v = values[i]?.value as string | undefined; if (v) out[k] = v })
  return out
}
