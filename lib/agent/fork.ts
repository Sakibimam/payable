// Test helper: an anvil fork of Sepolia on a free local port, forked at the live head.
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { createPublicClient, http, type PublicClient } from 'viem'
import { SEPOLIA } from '../config'

// The OS hands out an unused port, so parallel runs never share an anvil.
const freePort = () => new Promise<number>((ok, fail) => {
  const s = createServer().once('error', fail)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) })
})

// Forks at the upstream head: public Sepolia RPCs serve only recent state, so an older fork block
// turns every uncached storage read (a fresh ENS name, say) into a refused archive request.
export async function startFork(): Promise<{ client: PublicClient; url: string; block: bigint; stop: () => void }> {
  const upstream = process.env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl
  const block = await createPublicClient({ chain: SEPOLIA.chain, transport: http(upstream) }).getBlockNumber()
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(url, { timeout: 45_000, retryCount: 1 }) }) as PublicClient
  const p: ChildProcess = spawn('anvil', ['--fork-url', upstream, '--fork-block-number', String(block), '--port', String(port), '--chain-id', String(SEPOLIA.chainId), '--silent'], { stdio: 'ignore' })
  for (let i = 0; i < 150; i++) {
    if (p.exitCode !== null) throw new Error('anvil exited')
    try { await c.getBlockNumber(); return { client: c, url, block, stop: () => p.kill() } } catch { await new Promise(r => setTimeout(r, 200)) }
  }
  p.kill(); throw new Error('anvil fork did not come up')
}
