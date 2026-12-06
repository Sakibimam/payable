import { spawn, type ChildProcess } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createPublicClient, erc20Abi, hashTypedData, http, namehash, type PublicClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { FORK_PORTS, LIMITS, SEPOLIA, ZERO_ADDRESS } from '../../lib/config'
import type { PayParams } from '../../lib/abi/payRouter'

// Decodes the live governed account through a local anvil fork of Sepolia, then drives new held
// requests and owner decisions on the fork (never on Sepolia itself) and reads them back.
const PORT = FORK_PORTS.onchain
const FORK_URL = `http://127.0.0.1:${PORT}`
process.env.BLOX_RPC_URL = FORK_URL // lib/blox/ops (write path) talks to the fork only

let anvil: ChildProcess
let client: PublicClient
let read: typeof import('../../lib/blox/read')
let write: typeof import('../../lib/blox/write')
let gov: typeof import('../../lib/blox/governance')

async function waitForRpc() {
  for (let i = 0; i < 60; i++) {
    try {
      await client.getChainId()
      return
    } catch {
      await new Promise((r) => setTimeout(r, 500))
    }
  }
  throw new Error('anvil fork did not start')
}

beforeAll(async () => {
  anvil = spawn('anvil', ['--fork-url', process.env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl, '--port', String(PORT), '--silent'], { stdio: 'ignore' })
  // A fresh fork pulls every storage slot (the account history grows with every payment) from the remote RPC on first touch: allow slow first reads.
  client = createPublicClient({ chain: SEPOLIA.chain, transport: http(FORK_URL, { timeout: 90_000 }) }) as PublicClient
  await waitForRpc()
  read = await import('../../lib/blox/read')
  write = await import('../../lib/blox/write')
  gov = await import('../../lib/blox/governance')
}, 420_000)

afterAll(() => {
  anvil?.kill()
})

const params = (amountIn: bigint, recipient: `0x${string}`): PayParams => ({
  node: namehash('maya.eth'),
  recipient,
  tokenOut: SEPOLIA.tokens.USDC.address,
  fee: 3000,
  tickSpacing: 60,
  hooks: ZERO_ADDRESS,
  amountIn,
  minAmountOut: amountIn,
})

describe('lib/blox/read.ts against a Sepolia fork', () => {
  it('loadPayer returns the live deployment', async () => {
    const d = read.loadPayer()
    expect(d.chainId).toBe(11155111)
    expect(((await client.getCode({ address: d.account })) ?? '0x').length).toBeGreaterThan(2)
    expect(d.cap).toBe(LIMITS.cap.toString())
    for (const k of ['mint', 'deployPayRouter', 'whitelist', 'roles', 'fund', 'heldRequest', 'heldApprove', 'rejectDirect']) {
      expect(d.txs[k]?.hash, k).toMatch(/^0x[0-9a-f]{64}$/)
    }
  }, 420_000)

  it('listHeld decodes the approved live held payment from its Paid event', async () => {
    const d = read.loadPayer()
    const receipt = await client.getTransactionReceipt({ hash: d.txs.heldApprove.hash })
    const { parseEventLogs } = await import('viem')
    const { payRouterAbi } = await import('../../lib/abi/payRouter')
    const [paid] = parseEventLogs({ abi: payRouterAbi, logs: receipt.logs, eventName: 'Paid' })
    const held = await read.listHeld() // live Sepolia: the full history through a cold fork is slow
    const approved = held.filter((h) => h.status === 'approved')
    const match = approved.find((h) => h.params.recipient.toLowerCase() === paid.args.recipient.toLowerCase() && h.params.amountIn === paid.args.amountIn)
    expect(match, 'approved held payment matching the live Paid event').toBeDefined()
    expect(match!.params.node).toBe(paid.args.node)
    expect(match!.params.tokenOut.toLowerCase()).toBe(paid.args.tokenOut.toLowerCase())
    expect(match!.requester.toLowerCase()).toBe(d.agent.toLowerCase())
    expect(match!.releaseTime).toBeGreaterThan(0)
  }, 420_000)

  it('a new held request is listed pending with its exact params; owner cancel via typed data lists it cancelled', async () => {
    const d = read.loadPayer()
    const payee = privateKeyToAccount(process.env.PAYEE_PRIVATE_KEY as `0x${string}`).address
    const p = params(LIMITS.cap + 1_000_000n, payee)
    const req = await write.requestHeld(p)
    const pending = (await read.listHeld(client)).find((h) => h.bloxTxId === req.bloxTxId)
    expect(pending?.status).toBe('pending')
    expect(pending?.params).toEqual(p)
    expect(pending!.releaseTime).toBeGreaterThan(Number((await client.getBlock()).timestamp))

    const typed = await read.buildOwnerDecision(req.bloxTxId, 'cancel', client)
    expect(typed.domain.verifyingContract.toLowerCase()).toBe(d.account.toLowerCase())
    expect(BigInt((typed.message as any).txRecord.txId)).toBe(req.bloxTxId)
    const owner = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as `0x${string}`)
    const signature = await owner.signTypedData(typed as any)
    await write.relayOwnerDecision(typed, signature)
    expect((await read.listHeld(client)).find((h) => h.bloxTxId === req.bloxTxId)?.status).toBe('cancelled')
  }, 420_000)

  it('a decision signed by anyone but the owner is refused before broadcast', async () => {
    const payee = privateKeyToAccount(process.env.PAYEE_PRIVATE_KEY as `0x${string}`)
    const req = await write.requestHeld(params(LIMITS.cap + 2_000_000n, payee.address))
    const typed = await read.buildOwnerDecision(req.bloxTxId, 'approve', client)
    const forged = await payee.signTypedData(typed as any)
    await expect(write.relayOwnerDecision(typed, forged)).rejects.toThrow(/owner is/)
    expect((await read.listHeld(client)).find((h) => h.bloxTxId === req.bloxTxId)?.status).toBe('pending')
  }, 420_000)

  it('owner approve via typed data pays the held amount and lists it approved', async () => {
    const payee = privateKeyToAccount(process.env.PAYEE_PRIVATE_KEY as `0x${string}`).address
    const p = params(LIMITS.cap + 3_000_000n, payee)
    const req = await write.requestHeld(p)
    const typed = await read.buildOwnerDecision(req.bloxTxId, 'approve', client)
    const unsigned = await gov.buildDecisionMetaTx(client, read.loadPayer().account, req.bloxTxId, 'approve', read.loadPayer().owner)
    expect(hashTypedData(typed as any)).toBe(unsigned.message) // what the wallet signs is what EngineBlox verifies
    const before = await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })
    const owner = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as `0x${string}`)
    await write.relayOwnerDecision(typed, await owner.signTypedData(typed as any))
    const after = await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })
    expect(after - before).toBe(p.amountIn)
    expect((await read.listHeld(client)).find((h) => h.bloxTxId === req.bloxTxId)?.status).toBe('approved')
  }, 420_000)

  it('payInstant settles at the cap and fails above it; the daily cap stops split payments', async () => {
    const payee = privateKeyToAccount(process.env.PAYEE_PRIVATE_KEY as `0x${string}`).address
    // Start a fresh UTC day on the fork so the live day's spending does not count.
    const now = Number((await client.getBlock()).timestamp)
    await client.request({ method: 'evm_setNextBlockTimestamp' as any, params: [(Math.floor(now / 86_400) + 1) * 86_400 + 60] as any })
    await client.request({ method: 'evm_mine' as any, params: [] as any })
    const router = read.loadPayer().payRouter
    const { payRouterAbi } = await import('../../lib/abi/payRouter')
    expect(await client.readContract({ address: router, abi: payRouterAbi, functionName: 'remainingToday' })).toBe(LIMITS.dailyCap)
    const before = await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })
    await write.payInstant(params(LIMITS.cap, payee))
    const after = await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })
    expect(after - before).toBe(LIMITS.cap)
    await expect(write.payInstant(params(LIMITS.cap + 1n, payee))).rejects.toThrow(/FAILED/)
    await write.payInstant(params(LIMITS.dailyCap - LIMITS.cap, payee))
    const spent = await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })
    await expect(write.payInstant(params(1n, payee))).rejects.toThrow(/FAILED/)
    expect(await client.readContract({ address: SEPOLIA.tokens.USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payee] })).toBe(spent)
  }, 300_000)
})
