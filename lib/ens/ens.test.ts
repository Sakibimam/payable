// Runs the ENS module end to end against a local anvil fork of Sepolia (ENSv2 contracts as deployed).
import { spawn, type ChildProcess } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPublicClient, createWalletClient, http, publicActions, type Address } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { namehash } from 'viem/ens'
import { FORK_PORTS, PAYMENT_PREFERENCE_KEY, SEPOLIA } from '../config'
import { encodePaymentPreference } from '../ensip31'
import { permissionedResolverAbi } from './contracts'
import { dnsEncode, findResolver, readRecord, resolveAgentRecords, resolvePreference } from './index'
import { deployResolver, registerEthName, setEthAddress } from './register'
import { grantPreferenceRole, publishPreference, setAgentRecords, setDataRecord, type Wallet } from './write'

const url = `http://127.0.0.1:${FORK_PORTS.ens}`
const pub = createPublicClient({ chain: SEPOLIA.chain, transport: http(url) })
const mk = () => createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain: SEPOLIA.chain, transport: http(url) }).extend(publicActions) as unknown as Wallet
const payee = mk(), agent = mk(), stranger = mk()
const WETH = SEPOLIA.tokens.WETH.address, USDC = SEPOLIA.tokens.USDC.address
const fastForward = async (s: number) => { await pub.request({ method: 'evm_increaseTime', params: [s] } as any); await pub.request({ method: 'evm_mine' } as any) }
let anvil: ChildProcess | undefined
let name = '', resolver: Address

async function up(): Promise<boolean> { try { await pub.getChainId(); return true } catch { return false } }

beforeAll(async () => {
  if (!(await up())) {
    anvil = spawn('anvil', ['--fork-url', process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl, '--port', String(FORK_PORTS.ens), '--chain-id', String(SEPOLIA.chainId), '--silent'], { stdio: 'ignore' })
    for (let i = 0; i < 60 && !(await up()); i++) await new Promise(r => setTimeout(r, 500))
  }
  expect(await pub.getChainId()).toBe(SEPOLIA.chainId)
  for (const w of [payee, agent, stranger]) await pub.request({ method: 'anvil_setBalance', params: [w.account.address, '0x56BC75E2D63100000'] } as any)
  const r = await deployResolver(payee)
  resolver = r.resolver
  const reg = await registerEthName(payee, { label: 'payable' + Date.now().toString(36), owner: payee.account.address, resolver, waitSeconds: fastForward })
  name = reg.name
  await setEthAddress(payee, name, payee.account.address)
}, 180_000)

afterAll(() => { anvil?.kill() })

describe('ENSv2 payment-preference on a Sepolia fork', () => {
  it('registers the name in the ENSv2 registry with our PermissionedResolver', async () => {
    expect(await findResolver(name, pub as any)).toBe(resolver)
  })

  it('publishes WETH then USDC and resolves it spec-exactly through the Universal Resolver', async () => {
    await publishPreference(payee, name, [{ chainId: SEPOLIA.chainId, token: WETH }, { chainId: SEPOLIA.chainId, token: USDC }])
    const p = await resolvePreference(name, pub as any)
    expect(p.node).toBe(namehash(name))
    expect(p.resolver).toBe(resolver)
    expect(p.address).toBe(payee.account.address)
    expect(p.preference.status).toBe('valid')
    expect(p.preference.entries.map(e => [e.chainId, e.token])).toEqual([[SEPOLIA.chainId, WETH.toLowerCase()], [SEPOLIA.chainId, USDC.toLowerCase()]])
  }, 60_000)

  it('ignores the whole record when one entry is truncated', async () => {
    const bad = encodePaymentPreference([{ chainId: SEPOLIA.chainId, token: WETH }, { chainId: SEPOLIA.chainId, token: USDC }]).slice(0, -8) as `0x${string}`
    await setDataRecord(payee, name, PAYMENT_PREFERENCE_KEY, bad)
    const p = await resolvePreference(name, pub as any)
    expect(p.raw).toBe(bad)
    expect(p.preference).toEqual({ status: 'malformed', entries: [] })
  }, 60_000)

  it('a stranger cannot write the record', async () => {
    await expect(publishPreference(stranger, name, [{ chainId: SEPOLIA.chainId, token: USDC }])).rejects.toThrow()
  }, 60_000)

  it('EAC grant lets the payee agent set payment-preference and nothing else', async () => {
    await expect(publishPreference(agent, name, [{ chainId: SEPOLIA.chainId, token: USDC }])).rejects.toThrow()
    await grantPreferenceRole(payee, name, agent.account.address)
    await publishPreference(agent, name, [{ chainId: SEPOLIA.chainId, token: USDC }, { chainId: SEPOLIA.chainId, token: null }])
    const p = await resolvePreference(name, pub as any)
    expect(p.preference.entries.map(e => e.token)).toEqual([USDC.toLowerCase(), null])
    const dns = dnsEncode(name)
    await expect(pub.simulateContract({ account: agent.account, address: resolver, abi: permissionedResolverAbi, functionName: 'setText', args: [dns, 'url', 'x'] })).rejects.toThrow()
    await expect(pub.simulateContract({ account: agent.account, address: resolver, abi: permissionedResolverAbi, functionName: 'setData', args: [dns, 'other-key', '0x01'] })).rejects.toThrow()
    await expect(pub.simulateContract({ account: agent.account, address: resolver, abi: permissionedResolverAbi, functionName: 'setAddress', args: [dns, 60n, agent.account.address] })).rejects.toThrow()
    expect(await readRecord(pub, resolver, name, 'addr', [namehash(name)])).toBe(payee.account.address)
  }, 90_000)

  it('writes and resolves ENSIP-26 agent records', async () => {
    const recs = { 'agent-context': 'payer agent on Sepolia', 'agent-endpoint[mcp]': 'https://payable.example.org/mcp' }
    await setAgentRecords(payee, name, recs)
    expect(await resolveAgentRecords(name, pub as any)).toEqual(recs)
  }, 60_000)

  it('an unregistered name has no resolver and no preference', async () => {
    const p = await resolvePreference('nobody-' + Date.now().toString(36) + '.eth', pub as any)
    expect(p).toMatchObject({ resolver: null, address: null, raw: null, preference: { status: 'empty', entries: [] } })
  })
})
