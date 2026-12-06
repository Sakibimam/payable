// Test helper: an anvil fork of Sepolia on FORK_PORTS.agent.
import { spawn, type ChildProcess } from 'node:child_process'
import { createPublicClient, http, type PublicClient } from 'viem'
import { SEPOLIA, FORK_PORTS } from '../config'

export const FORK_URL = `http://127.0.0.1:${FORK_PORTS.agent}`

export async function startFork(): Promise<{ client: PublicClient; stop: () => void }> {
  const upstream = process.env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl
  const p: ChildProcess = spawn('anvil', ['--fork-url', upstream, '--port', String(FORK_PORTS.agent), '--chain-id', String(SEPOLIA.chainId), '--silent'], { stdio: 'ignore' })
  const client = createPublicClient({ chain: SEPOLIA.chain, transport: http(FORK_URL, { timeout: 120_000 }) }) as PublicClient
  for (let i = 0; i < 100; i++) {
    if (p.exitCode !== null) throw new Error('anvil exited (port ' + FORK_PORTS.agent + ' busy?)')
    try { await client.getBlockNumber(); return { client, stop: () => p.kill() } } catch { await new Promise(r => setTimeout(r, 200)) }
  }
  p.kill(); throw new Error('anvil fork did not come up')
}
