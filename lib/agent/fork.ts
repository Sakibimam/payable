// Test helper: an anvil fork of Sepolia on FORK_PORTS.agent.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createPublicClient, http, type PublicClient } from 'viem'
import { SEPOLIA, FORK_PORTS, DEPLOYMENT_FILES } from '../config'

export const FORK_URL = `http://127.0.0.1:${FORK_PORTS.agent}`
const client = () => createPublicClient({ chain: SEPOLIA.chain, transport: http(FORK_URL, { timeout: 300_000, retryCount: 0 }) }) as PublicClient

// Fork at a block that stays the same for ~1h (300 blocks) so anvil's on-disk RPC cache serves reruns,
// but never before the latest live deployment tx.
async function forkBlock(upstream: string): Promise<bigint> {
  const latest = await createPublicClient({ chain: SEPOLIA.chain, transport: http(upstream) }).getBlockNumber()
  let floor = latest - (latest % 300n)
  for (const f of Object.values(DEPLOYMENT_FILES)) {
    if (!existsSync(f)) continue
    for (const t of Object.values((JSON.parse(readFileSync(f, 'utf8')).txs ?? {}) as Record<string, { block: number }>))
      if (BigInt(t.block) >= floor) floor = BigInt(t.block) + 1n
  }
  return floor > latest ? latest : floor
}

export async function startFork(): Promise<{ client: PublicClient; block: bigint; stop: () => void }> {
  const c = client()
  if (await c.getBlockNumber().then(() => true, () => false)) throw new Error(`port ${FORK_PORTS.agent} is already serving RPC: stop the stray anvil first`)
  const upstream = process.env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl
  const block = await forkBlock(upstream)
  const p: ChildProcess = spawn('anvil', ['--fork-url', upstream, '--fork-block-number', String(block), '--port', String(FORK_PORTS.agent), '--chain-id', String(SEPOLIA.chainId), '--silent'], { stdio: 'ignore' })
  for (let i = 0; i < 150; i++) {
    if (p.exitCode !== null) throw new Error('anvil exited')
    try { await c.getBlockNumber(); return { client: c, block, stop: () => p.kill() } } catch { await new Promise(r => setTimeout(r, 200)) }
  }
  p.kill(); throw new Error('anvil fork did not come up')
}
