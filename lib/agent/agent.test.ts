import { existsSync, readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PublicClient } from 'viem'
import { bestRoute } from './route'
import { planPayment, modeFor } from './index'
import { SEPOLIA, V4_FEE_TIERS, LIMITS, SLIPPAGE_BPS, DEPLOYMENT_FILES, type EnsDeployment, type LedgerEntry } from '../config'
import { startFork, FORK_URL } from './fork'

const T = 900_000
const lc = (s: string) => s.toLowerCase()
let fork: { client: PublicClient; block: bigint; stop: () => void }
beforeAll(async () => { fork = await startFork() }, 60_000)
afterAll(() => fork?.stop())

describe('bestRoute (Uniswap v4 Quoter, Sepolia fork)', () => {
  it('quotes USDC -> WETH on a standard fee tier, more in gives more out', async () => {
    const one = await bestRoute(fork.client, SEPOLIA.tokens.WETH.address, 1_000_000n)
    const two = await bestRoute(fork.client, SEPOLIA.tokens.WETH.address, 2_000_000n)
    expect(one!.quoteOut).toBeGreaterThan(0n)
    expect(V4_FEE_TIERS.some(t => t.fee === one!.pool.fee && t.tickSpacing === one!.pool.tickSpacing)).toBe(true)
    expect(two!.quoteOut).toBeGreaterThan(one!.quoteOut)
  }, T)
  it('USDC to USDC needs no swap', async () => {
    expect(await bestRoute(fork.client, SEPOLIA.tokens.USDC.address, 7n)).toEqual({ pool: { fee: 0, tickSpacing: 0, hooks: '0x0000000000000000000000000000000000000000' }, quoteOut: 7n })
  })
  it('returns null for a token with no v4 pool', async () => {
    expect(await bestRoute(fork.client, SEPOLIA.poolManager, 1_000_000n)).toBeNull()
  }, T)
})

describe('planPayment', () => {
  it('maps amounts to instant / held / refused at the limits', () => {
    expect(modeFor(LIMITS.cap).mode).toBe('instant')
    expect(modeFor(LIMITS.cap + 1n).mode).toBe('held')
    expect(modeFor(LIMITS.heldMax).mode).toBe('held')
    expect(modeFor(LIMITS.heldMax + 1n).mode).toBe('refused')
    // the on-chain daily budget: a payment under the cap that does not fit what is left today waits for the owner
    expect(modeFor(LIMITS.cap, LIMITS.cap).mode).toBe('instant')
    expect(modeFor(LIMITS.cap, LIMITS.cap - 1n).mode).toBe('held')
    expect(modeFor(1n, 0n).mode).toBe('held')
  })
  it('rejects bad amounts and tokens', async () => {
    for (const amount of ['-1', 'abc', '1.1234567', '0'])
      await expect(planPayment({ name: 'x.eth', amount, token: 'USDC' }, fork.client)).rejects.toThrow()
    await expect(planPayment({ name: 'x.eth', amount: '1', token: 'DAI' as 'USDC' }, fork.client)).rejects.toThrow()
  })
  it('refuses a name with no addr record (failing path)', async () => {
    const p = await planPayment({ name: `payable-nobody-${Date.now()}.eth`, amount: '1', token: 'USDC' }, fork.client)
    expect(p.mode).toBe('refused')
    expect(p.reason).toMatch(/addr record/)
  }, T)

  const ens = existsSync(DEPLOYMENT_FILES.ens) ? (JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment) : null
  it.runIf(ens)('pays the payee in the first ENSIP-31 entry (WETH) and ignores a malformed record', async () => {
    const p = await planPayment({ name: ens!.payeeName, amount: '1', token: 'USDC' }, fork.client)
    expect([p.mode, p.recordStatus, lc(p.recipient), lc(p.tokenOut)]).toEqual(['instant', 'valid', lc(ens!.payeeAddress), lc(SEPOLIA.tokens.WETH.address)])
    expect(p.minAmountOut).toBe((p.quoteOut * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n)
    expect((await planPayment({ name: ens!.payeeName, amount: '30', token: 'USDC' }, fork.client)).mode).toBe('held')
    const bad = await planPayment({ name: ens!.malformedName, amount: '1', token: 'USDC' }, fork.client)
    expect([bad.recordStatus, lc(bad.tokenOut), bad.quoteOut]).toEqual(['malformed', lc(SEPOLIA.tokens.USDC.address), 1_000_000n])
  }, T)
})

// Sends real governed transactions on the fork (cold public-RPC state makes this 10+ minutes): AGENT_FORK_EXEC=1 to run.
describe.runIf(process.env.AGENT_FORK_EXEC === '1' && existsSync(DEPLOYMENT_FILES.payer) && existsSync(DEPLOYMENT_FILES.ens))('executePlan on the fork', () => {
  const ens = () => JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment
  const load = async () => { process.env.SEPOLIA_RPC_URL = process.env.BLOX_RPC_URL = FORK_URL; return import('./execute') }
  const collect: LedgerEntry[] = []
  const record = (e: Omit<LedgerEntry, 'seq' | 'ts' | 'prevHash' | 'hash'>) => { const x = { ...e, seq: collect.length, ts: '', prevHash: '0x', hash: '0x' } as LedgerEntry; collect.push(x); return x }

  it('a plan whose minimum out is above the live quote reverts and ledgers nothing (failing path)', async () => {
    const { executePlan } = await load()
    const p = await planPayment({ name: ens().payeeName, amount: '1', token: 'USDC' }, fork.client)
    await expect(executePlan({ ...p, minAmountOut: p.quoteOut * 2n }, { client: fork.client, record })).rejects.toThrow(/FAILED|Slippage|revert/)
    expect(collect).toHaveLength(0)
  }, T)
  it('an instant 1 USDC payment settles: Paid event, WETH lands, ledgered', async () => {
    const { executePlan } = await load()
    const p = await planPayment({ name: ens().payeeName, amount: '1', token: 'USDC' }, fork.client)
    const e = await executePlan(p, { client: fork.client, record })
    expect([e.kind, e.status, lc(e.tokenOut)]).toEqual(['pay', 'settled', lc(SEPOLIA.tokens.WETH.address)])
    expect(BigInt(e.amountOut!)).toBeGreaterThanOrEqual(p.minAmountOut)
  }, T)
})
