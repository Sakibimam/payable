// ENSIP-25: an ENS name and an ERC-8004 agent are linked both ways. The registry entry claims the name
// (on-chain metadata "ens"), the name attests the registry entry (text record agent-registration[<ERC-7930 registry>][<agentId>]).
// A payer that verifies only one direction can be fooled by whoever controls the other side, so verifyAgentLink needs both.
import { bytesToString, hexToBytes, parseAbi, parseEventLogs, type Address, type Hex, type PublicClient } from 'viem'
import { normalize } from 'viem/ens'
import { SEPOLIA } from '../config'
import { encodeInteropAddress } from '../ensip31'
import { resolveText } from './index'

/** The canonical ERC-8004 Identity Registry on Ethereum Sepolia (erc-8004/erc-8004-contracts README). */
export const IDENTITY_REGISTRY = { chainId: SEPOLIA.chainId, address: '0x8004A818BFB912233c491871b3d84c89A494BD9e' as Address } as const

/** Registry-side claim: on-chain ERC-8004 metadata key holding the claimed ENS name (UTF-8). */
export const REGISTRY_ENS_KEY = 'ens'
/** Name-side lookup hint: which registry entry this name claims. Never trusted, both links are still checked. */
export const AGENT_ID_KEY = 'agent-id'

type Reg = { chainId: number; address: Address }
export const registryInterop = (reg: Reg = IDENTITY_REGISTRY): Hex => encodeInteropAddress({ chainId: reg.chainId, address: reg.address })
export const registrationKey = (agentId: bigint | string, reg: Reg = IDENTITY_REGISTRY) => `agent-registration[${registryInterop(reg)}][${agentId}]`

export const identityRegistryAbi = parseAbi([
  'struct MetadataEntry { string metadataKey; bytes metadataValue; }',
  'function register(string agentURI, MetadataEntry[] metadata) returns (uint256 agentId)',
  'function setAgentURI(uint256 agentId, string newURI)',
  'function getMetadata(uint256 agentId, string metadataKey) view returns (bytes)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function tokenURI(uint256 tokenId) view returns (string)',
  'function getAgentWallet(uint256 agentId) view returns (address)',
  'event Registered(uint256 indexed agentId, string agentURI, address indexed owner)',
])

export type AgentLink = {
  name: string
  verified: boolean
  agentId: string | null
  registry: Address
  key: string | null // the ENSIP-25 text key that was resolved
  registryClaimsName: boolean // registry -> ENS: on-chain metadata "ens" equals the name
  nameAttestsEntry: boolean // ENS -> registry: the agent-registration text record is non-empty
  owner: Address | null
  agentWallet: Address | null
  reason?: string
}

/** Registration file (ERC-8004 registration-v1) as a data URI: the identity lives on-chain, no host to go dark. */
export function registrationFile(p: { name: string; description: string; agentId?: bigint; services?: { name: string; endpoint: string; version?: string }[] }): string {
  const json = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: p.name,
    description: p.description,
    services: [{ name: 'ENS', endpoint: p.name, version: 'v1' }, ...(p.services ?? [])],
    active: true,
    registrations: p.agentId === undefined ? [] : [{ agentId: Number(p.agentId), agentRegistry: `eip155:${IDENTITY_REGISTRY.chainId}:${IDENTITY_REGISTRY.address}` }],
  }
  return 'data:application/json;base64,' + btoa(JSON.stringify(json))
}

export const agentIdFromReceipt = (logs: Parameters<typeof parseEventLogs>[0]['logs']): bigint => {
  const [ev] = parseEventLogs({ abi: identityRegistryAbi, eventName: 'Registered', logs: logs as any }) as any[]
  if (!ev) throw new Error('no Registered event')
  return ev.args.agentId as bigint
}

/**
 * Verifies a name against the ERC-8004 Identity Registry in both directions, live. Returns verified=false with a reason
 * for any name that lacks the hint, the text attestation, or a registry entry that claims it.
 */
export async function verifyAgentLink(nameIn: string, client: PublicClient): Promise<AgentLink> {
  const name = normalize(nameIn)
  const base: AgentLink = { name, verified: false, agentId: null, registry: IDENTITY_REGISTRY.address, key: null, registryClaimsName: false, nameAttestsEntry: false, owner: null, agentWallet: null }
  const hint = await resolveText(name, AGENT_ID_KEY, client)
  if (!hint) return { ...base, reason: `${name} publishes no ${AGENT_ID_KEY} record, so no registry entry is linked` }
  if (!/^\d+$/.test(hint)) return { ...base, reason: `${AGENT_ID_KEY} is not a number: ${hint.slice(0, 40)}` }
  const id = BigInt(hint)
  const key = registrationKey(id)
  const reg = (functionName: 'getMetadata' | 'ownerOf' | 'getAgentWallet', args: readonly unknown[]) =>
    client.readContract({ address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName, args } as any).catch(() => null)
  const [attest, claim, owner, wallet] = await Promise.all([
    resolveText(name, key, client),
    reg('getMetadata', [id, REGISTRY_ENS_KEY]) as Promise<Hex | null>,
    reg('ownerOf', [id]) as Promise<Address | null>,
    reg('getAgentWallet', [id]) as Promise<Address | null>,
  ])
  const claimed = claim && claim !== '0x' ? bytesToString(hexToBytes(claim)) : ''
  const out: AgentLink = {
    ...base, agentId: id.toString(), key, owner, agentWallet: wallet,
    nameAttestsEntry: !!attest, registryClaimsName: !!owner && claimed !== '' && (() => { try { return normalize(claimed) === name } catch { return false } })(),
  }
  if (!owner) return { ...out, reason: `registry entry ${id} does not exist` }
  if (!out.nameAttestsEntry) return { ...out, reason: `${name} does not publish ${key}` }
  if (!out.registryClaimsName) return { ...out, reason: claimed ? `registry entry ${id} claims ${claimed}, not ${name}` : `registry entry ${id} claims no ENS name` }
  return { ...out, verified: true }
}

