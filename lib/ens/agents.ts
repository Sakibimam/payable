// Writes for ENSIP-25: register an agent in the ERC-8004 Identity Registry (claiming an ENS name), then let the name's
// owner attest the entry with the agent-registration text record.
import { stringToHex, type Hex } from 'viem'
import { getTransactionReceipt, readContract } from 'viem/actions'
import { AGENT_ID_KEY, agentIdFromReceipt, IDENTITY_REGISTRY, identityRegistryAbi, registrationFile, registrationKey, REGISTRY_ENS_KEY, verifyAgentLink } from './ensip25'
import { send, setAgentRecords, until, type Wallet } from './write'

export type AgentRegistration = { agentId: bigint; register: { hash: Hex; block: number }; uri: { hash: Hex; block: number } }

/**
 * The agent (msg.sender) registers itself: register() mints the identity with the on-chain "ens" claim, then
 * setAgentURI() republishes the registration file with its own agentId. Both calls are read back.
 */
export async function registerAgentIdentity(agent: Wallet, p: { name: string; description: string; services?: { name: string; endpoint: string; version?: string }[] }): Promise<AgentRegistration> {
  const file = { name: p.name, description: p.description, services: p.services }
  const register = await send(agent, {
    address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName: 'register',
    args: [registrationFile(file), [{ metadataKey: REGISTRY_ENS_KEY, metadataValue: stringToHex(p.name) }]],
  })
  const agentId = agentIdFromReceipt((await getTransactionReceipt(agent, { hash: register.hash })).logs)
  const uri = await send(agent, { address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName: 'setAgentURI', args: [agentId, registrationFile({ ...file, agentId })] })
  await until(`registry entry ${agentId} claims ${p.name}`, async () => {
    const [claim, tokenURI] = await Promise.all([
      readContract(agent, { address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName: 'getMetadata', args: [agentId, REGISTRY_ENS_KEY] }),
      readContract(agent, { address: IDENTITY_REGISTRY.address, abi: identityRegistryAbi, functionName: 'tokenURI', args: [agentId] }),
    ])
    return claim.toLowerCase() === stringToHex(p.name).toLowerCase() && tokenURI === registrationFile({ ...file, agentId })
  })
  return { agentId, register, uri }
}

/** The name owner publishes agent-id and agent-registration[<registry>][<agentId>] = "1", then waits until both links verify. */
export async function linkNameToAgent(owner: Wallet, name: string, agentId: bigint): Promise<Hex> {
  const hash = await setAgentRecords(owner, name, { [AGENT_ID_KEY]: agentId.toString(), [registrationKey(agentId)]: '1' })
  await until(`${name} verifies both ways against registry entry ${agentId}`, async () => (await verifyAgentLink(name, owner as any)).verified)
  return hash
}
