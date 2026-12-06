// The payee's own agent keeps its ENSIP-31 payment-preference current from live state. The goal lives on the payee's
// ENS name (text record payment-target = decimal WETH to accumulate); the agent holds an Enhanced Access Control grant
// on the payment-preference record only, reads the payee's WETH balance, and rewrites the record when the goal flips.
import { erc20Abi, parseUnits, type Address, type PublicClient } from 'viem'
import { readContract } from 'viem/actions'
import { SEPOLIA } from '../config'
import { resolvePreference, resolveText } from './index'
import { publishPreference, type Wallet } from './write'

export const PAYMENT_TARGET_KEY = 'payment-target'
const WETH = SEPOLIA.tokens.WETH, USDC = SEPOLIA.tokens.USDC
const entry = (t: { address: Address }) => ({ chainId: SEPOLIA.chainId, token: t.address })

/** WETH wei the payee wants to hold, from the payment-target text record; null for a missing or malformed goal (the agent then leaves the record alone). */
export function parseTarget(text: string): bigint | null {
  const t = text.trim()
  if (!/^\d+(\.\d{1,18})?$/.test(t)) return null
  const v = parseUnits(t, WETH.decimals)
  return v > 0n ? v : null
}

/** Goal not met: ask for WETH first. Goal met: ask for USDC first and keep WETH as the fallback. */
export function decideEntries(balance: bigint, target: bigint) {
  return balance >= target ? [entry(USDC), entry(WETH)] : [entry(WETH), entry(USDC)]
}

export type Reconcile = { name: string; holder: Address; balance: bigint; target: bigint | null; entries: ReturnType<typeof decideEntries> | null; changed: boolean; hash?: `0x${string}` }

/** One agent pass: read goal and balance live, compare with the published record, write only when they disagree. */
export async function reconcilePreference(agent: Wallet, p: { name: string }): Promise<Reconcile> {
  const client = agent as unknown as PublicClient
  const [rec, targetText] = await Promise.all([resolvePreference(p.name, client), resolveText(p.name, PAYMENT_TARGET_KEY, client)])
  if (!rec.address) throw new Error(p.name + ' has no addr record')
  const balance = await readContract(agent, { address: WETH.address, abi: erc20Abi, functionName: 'balanceOf', args: [rec.address] })
  const target = parseTarget(targetText)
  if (target === null) return { name: p.name, holder: rec.address, balance, target, entries: null, changed: false }
  const entries = decideEntries(balance, target)
  const current = rec.preference.status === 'valid' ? rec.preference.entries.map(e => e.token?.toLowerCase()) : []
  if (current.join() === entries.map(e => e.token.toLowerCase()).join()) return { name: p.name, holder: rec.address, balance, target, entries, changed: false }
  const hash = await publishPreference(agent, p.name, entries)
  return { name: p.name, holder: rec.address, balance, target, entries, changed: true, hash }
}
