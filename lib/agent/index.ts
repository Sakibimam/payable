import { parseUnits, getAddress, type Address, type Hex, type PublicClient } from 'viem'
import { resolvePreference } from '../ens/index'
import { IDENTITY_REGISTRY, verifyAgentLink, type AgentLink } from '../ens/ensip25'
import { SEPOLIA, LIMITS, SLIPPAGE_BPS, ZERO_ADDRESS } from '../config'
import { bestRoute, sepoliaClient, NO_SWAP, type Pool } from './route'
import { payRouterAbi } from '../abi/payRouter'
import { loadPayer } from '../blox/read'

export { bestRoute, sepoliaClient, type Pool }

const USDC = SEPOLIA.tokens.USDC
const lc = (a: string) => a.toLowerCase()

// Browser-safe: nothing in this import graph touches fs or node built-ins. lib/agent/execute.ts holds the Node half.

export type Plan = {
  name: string
  node: Hex
  recordStatus: 'valid' | 'malformed' | 'empty'
  recordRaw: Hex | null
  recipient: Address
  tokenIn: Address
  tokenOut: Address
  amountIn: bigint
  quoteOut: bigint
  minAmountOut: bigint
  pool: Pool
  mode: 'instant' | 'held' | 'refused'
  reason?: string
  agentLink: AgentLink // ENSIP-25 verification of the payee name against the ERC-8004 registry, both directions
  block: number // block every read of this plan was pinned to
}

const unlinked = (name: string): AgentLink => ({ name, verified: false, agentId: null, registry: IDENTITY_REGISTRY.address, key: null, registryClaimsName: false, nameAttestsEntry: false, owner: null, agentWallet: null, reason: 'not checked' })

/** remainingToday: what PayRouter.pay may still move today (on-chain daily cap); omit to judge by the per-payment cap alone. */
export function modeFor(amountIn: bigint, remainingToday?: bigint): { mode: Plan['mode']; reason?: string } {
  if (amountIn <= LIMITS.cap && (remainingToday === undefined || amountIn <= remainingToday)) return { mode: 'instant' }
  if (amountIn <= LIMITS.cap) return { mode: 'held', reason: `above the ${remainingToday} left of today's ${LIMITS.dailyCap} instant budget: held in the Bloxchain time lock for owner approval` }
  if (amountIn <= LIMITS.heldMax) return { mode: 'held', reason: `above the ${LIMITS.cap} instant cap: held in the Bloxchain time lock for owner approval` }
  return { mode: 'refused', reason: `above the ${LIMITS.heldMax} held maximum` }
}

export async function planPayment(req: { name: string; amount: string; token: 'USDC' }, client: PublicClient = sepoliaClient()): Promise<Plan> {
  if (req.token !== 'USDC') throw new Error('only USDC payments are supported, got ' + req.token)
  if (!/^\d+(\.\d{1,6})?$/.test(req.amount.trim())) throw new Error('amount must be a positive decimal with at most 6 places, got ' + req.amount)
  const amountIn = parseUnits(req.amount.trim(), USDC.decimals)
  if (amountIn <= 0n) throw new Error('amount must be positive')
  const block = await client.getBlockNumber()
  const r = await resolvePreference(req.name, client)
  const base = {
    name: req.name, node: r.node, recordStatus: r.preference.status, recordRaw: r.raw, block: Number(block),
    tokenIn: USDC.address as Address, amountIn,
  }
  let agentLink: AgentLink | undefined
  const refuse = (reason: string): Plan => ({ ...base, agentLink: agentLink ?? unlinked(r.name), recipient: r.address ?? ZERO_ADDRESS, tokenOut: USDC.address, quoteOut: 0n, minAmountOut: 0n, pool: NO_SWAP, mode: 'refused', reason })
  if (!r.address || lc(r.address) === lc(ZERO_ADDRESS)) return refuse('name has no ETH addr record')
  // ENSIP-25 gate: pay only a name that is linked to an ERC-8004 agent entry in both directions.
  agentLink = await verifyAgentLink(r.name, client)
  if (!agentLink.verified) return refuse('ENSIP-25 link does not verify: ' + agentLink.reason)

  let route: { tokenOut: Address; pool: Pool; quoteOut: bigint } | null = null
  const skipped: string[] = []
  if (r.preference.status === 'valid') {
    for (const e of r.preference.entries) {
      if (e.chainId !== SEPOLIA.chainId) { skipped.push(`chain ${e.chainId} is not Sepolia`); continue }
      const tokenOut = e.token ? getAddress(e.token) : (ZERO_ADDRESS as Address)
      const q = await bestRoute(client, tokenOut, amountIn, block)
      if (q) { route = { tokenOut, ...q }; break }
      skipped.push(`no live v4 route USDC -> ${tokenOut}`)
    }
    if (!route) return refuse('no payment-preference entry is payable from USDC on Sepolia: ' + skipped.join('; '))
  } else {
    // ENSIP-31: an empty or malformed record is ignored as a whole; pay the sent asset to the addr record.
    route = { tokenOut: USDC.address, pool: NO_SWAP, quoteOut: amountIn }
  }
  const minAmountOut = (route.quoteOut * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n
  const remaining = amountIn <= LIMITS.cap
    ? await client.readContract({ address: loadPayer().payRouter, abi: payRouterAbi, functionName: 'remainingToday', blockNumber: block })
    : undefined
  const m = modeFor(amountIn, remaining)
  const notes = [r.preference.status !== 'valid' ? `record ${r.preference.status}: ignored per ENSIP-31, paying USDC to the addr record` : '', ...skipped.map(s => 'skipped ' + s), m.reason ?? '']
  return { ...base, agentLink, recipient: getAddress(r.address), tokenOut: route.tokenOut, pool: route.pool, quoteOut: route.quoteOut, minAmountOut, mode: m.mode, reason: notes.filter(Boolean).join('; ') || undefined }
}

/** JSON-safe view (bigints as decimal strings). */
export const toJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x)))
