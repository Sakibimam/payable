import { createPublicClient, http, type Address, type PublicClient } from 'viem'
import { SEPOLIA, V4_FEE_TIERS, ZERO_ADDRESS } from '../config'

export type Pool = { fee: number; tickSpacing: number; hooks: Address }

const v4QuoterAbi = [{
  type: 'function', name: 'quoteExactInputSingle', stateMutability: 'nonpayable',
  inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'poolKey', type: 'tuple', components: [
      { name: 'currency0', type: 'address' }, { name: 'currency1', type: 'address' },
      { name: 'fee', type: 'uint24' }, { name: 'tickSpacing', type: 'int24' }, { name: 'hooks', type: 'address' },
    ] },
    { name: 'zeroForOne', type: 'bool' }, { name: 'exactAmount', type: 'uint128' }, { name: 'hookData', type: 'bytes' },
  ] }],
  outputs: [{ name: 'amountOut', type: 'uint256' }, { name: 'gasEstimate', type: 'uint256' }],
}] as const

const USDC = SEPOLIA.tokens.USDC
export const NO_SWAP: Pool = { fee: 0, tickSpacing: 0, hooks: ZERO_ADDRESS }
const lc = (a: string) => a.toLowerCase()

export function sepoliaClient(): PublicClient {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  return createPublicClient({ chain: SEPOLIA.chain, transport: http(env?.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl) }) as PublicClient
}

/** Best live Uniswap v4 route USDC -> tokenOut across the standard fee tiers (hookless pools); null when no pool quotes. */
export async function bestRoute(client: PublicClient, tokenOut: Address, amountIn: bigint, blockNumber?: bigint): Promise<{ pool: Pool; quoteOut: bigint } | null> {
  if (lc(tokenOut) === lc(USDC.address)) return { pool: NO_SWAP, quoteOut: amountIn }
  const zeroForOne = BigInt(USDC.address) < BigInt(tokenOut)
  const [currency0, currency1] = zeroForOne ? [USDC.address, tokenOut] : [tokenOut, USDC.address]
  const quotes = await Promise.allSettled(V4_FEE_TIERS.map(t => client.simulateContract({
    address: SEPOLIA.v4Quoter, abi: v4QuoterAbi, functionName: 'quoteExactInputSingle', blockNumber,
    args: [{ poolKey: { currency0, currency1, fee: t.fee, tickSpacing: t.tickSpacing, hooks: ZERO_ADDRESS }, zeroForOne, exactAmount: amountIn, hookData: '0x' }],
  }).then(r => ({ pool: { fee: t.fee, tickSpacing: t.tickSpacing, hooks: ZERO_ADDRESS as Address }, quoteOut: r.result[0] }))))
  let best: { pool: Pool; quoteOut: bigint } | null = null
  for (const q of quotes) if (q.status === 'fulfilled' && q.value.quoteOut > 0n && (!best || q.value.quoteOut > best.quoteOut)) best = q.value
  return best
}
