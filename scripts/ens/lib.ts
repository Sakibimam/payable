// Node-side helpers for the ENS scripts: keys from the gitignored .env, live-Sepolia guard, deployment file.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createPublicClient, createWalletClient, http, publicActions, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { DEPLOYMENT_FILES, SEPOLIA, type EnsDeployment, type TxRef } from '../../lib/config'
import type { Wallet } from '../../lib/ens/write'

const root = new URL('../../', import.meta.url).pathname
process.chdir(root)

export function loadEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].replace(/\s+#.*$/, '').trim()
  }
  return env
}
export const env = loadEnv()
export const rpcUrl = process.env.SEPOLIA_RPC_URL || env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl
export const client = createPublicClient({ chain: SEPOLIA.chain, transport: http(rpcUrl) })

/** A wallet for a key in the gitignored .env; a fleet agent's key is created on first use (never printed). */
export function wallet(role: string, create = false): Wallet {
  if (create && !env[role + '_PRIVATE_KEY']) {
    const k = generatePrivateKey()
    writeFileSync('.env', readFileSync('.env', 'utf8').replace(/\n?$/, `\n${role}_PRIVATE_KEY=${k}\n`), { mode: 0o600 })
    env[role + '_PRIVATE_KEY'] = k
  }
  const key = env[role + '_PRIVATE_KEY'] as Hex
  if (!key) throw new Error(`missing ${role}_PRIVATE_KEY in .env`)
  return createWalletClient({ account: privateKeyToAccount(key), chain: SEPOLIA.chain, transport: http(rpcUrl) }).extend(publicActions) as unknown as Wallet
}

/** Deployment files are written from live Sepolia only: refuse a local fork or another chain. */
export async function assertLiveSepolia(): Promise<void> {
  const [id, version] = await Promise.all([client.getChainId(), client.request({ method: 'web3_clientVersion' as any }) as Promise<string>])
  if (id !== SEPOLIA.chainId) throw new Error('RPC is not Sepolia: chain ' + id)
  if (/anvil|hardhat|ganache/i.test(version) || /127\.0\.0\.1|localhost/.test(rpcUrl)) throw new Error('refusing to write deployments from a local node: ' + version)
}

export function readDeployment(): Partial<EnsDeployment> & { txs: Record<string, TxRef> } {
  const f = DEPLOYMENT_FILES.ens
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : { chainId: SEPOLIA.chainId, txs: {} }
}

export function saveDeployment(d: Partial<EnsDeployment>): void {
  mkdirSync(dirname(DEPLOYMENT_FILES.ens), { recursive: true })
  writeFileSync(DEPLOYMENT_FILES.ens, JSON.stringify({ chainId: SEPOLIA.chainId, ...d }, null, 2) + '\n')
}

/** Sets KEY=value in .env in place (adds the line if absent). Only for public values such as ENS names. */
export function setEnv(key: string, value: string): void {
  const text = readFileSync('.env', 'utf8')
  const re = new RegExp('^' + key + '=.*$', 'm')
  writeFileSync('.env', re.test(text) ? text.replace(re, `${key}=${value}`) : text.replace(/\n?$/, `\n${key}=${value}\n`))
  env[key] = value
}

export const tx = (t: { hash: Hex; block: number }): TxRef => ({ hash: t.hash, block: t.block })
export const link = (h: Hex) => `${SEPOLIA.explorer}/tx/${h}`
export const addressOf = (role: string): Address => wallet(role).account.address
export const arg = (flag: string): string | undefined => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
