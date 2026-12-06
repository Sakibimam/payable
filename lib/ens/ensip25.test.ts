import { describe, expect, it } from 'vitest'
import { encodeInteropAddress } from '../ensip31'
import { AGENT_ID_KEY, IDENTITY_REGISTRY, registrationFile, registrationKey, registryInterop } from './ensip25'

describe('ENSIP-25 keys', () => {
  it('matches the spec example for the mainnet registry (ERC-8004, agent 167)', () => {
    const mainnet = encodeInteropAddress({ chainId: 1, address: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' })
    expect(mainnet).toBe('0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432')
    expect(registrationKey(167n, { chainId: 1, address: '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432' }))
      .toBe('agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]')
  })
  it('encodes the Sepolia registry with a 3-byte chain reference', () => {
    expect(registryInterop()).toBe('0x00010000' + '03aa36a7' + '14' + IDENTITY_REGISTRY.address.slice(2).toLowerCase())
    expect(registrationKey(12028n)).toBe(`agent-registration[${registryInterop()}][12028]`)
    expect(AGENT_ID_KEY).toBe('agent-id')
  })
  it('publishes the registration file as a data URI that names the ENS name and, once known, the agentId', () => {
    const json = (u: string) => JSON.parse(atob(u.replace('data:application/json;base64,', '')))
    expect(json(registrationFile({ name: 'maya.eth', description: 'x' })).registrations).toEqual([])
    const f = json(registrationFile({ name: 'maya.eth', description: 'x', agentId: 7n }))
    expect(f.services[0]).toEqual({ name: 'ENS', endpoint: 'maya.eth', version: 'v1' })
    expect(f.registrations).toEqual([{ agentId: 7, agentRegistry: `eip155:11155111:${IDENTITY_REGISTRY.address}` }])
  })
})
