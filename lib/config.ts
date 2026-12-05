import type { Address, Hex } from 'viem'
import { mainnet, robinhood, robinhoodTestnet, sepolia } from 'viem/chains'

// Shared, browser-safe constants. Every address below was read from chain on 2026-12-05
// (cast code / cast call against https://rpc.mainnet.chain.robinhood.com, block ~130.47M).
// Changes go through the lead: modules import this file, they do not edit it.

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const

export const ROBINHOOD = {
  chain: robinhood,
  rpcUrl: 'https://rpc.mainnet.chain.robinhood.com',
  explorer: 'https://robinhoodchain.blockscout.com',
  // Quoter.poolManager() on 4663
  poolManager: '0x8366a39CC670B4001A1121B8F6A443A643e40951' as Address,
  v4Quoter: '0x8dc178efb8111bb0973dd9d722ebeff267c98f94' as Address,
  universalRouter: '0x204FAca1764B154221e35c0d20aBb3c525710498' as Address,
  tokens: {
    USDG: { address: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' as Address, decimals: 6, symbol: 'USDG' },
    NVDA: { address: '0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC' as Address, decimals: 18, symbol: 'NVDA' },
  },
} as const

// Bloxchain official network (robinhood-testnet, createx-v1.1.0). Used for live governance
// rehearsal; Uniswap v4 presence on 46630 is not established, swaps are proven on 4663.
export const ROBINHOOD_TESTNET = {
  chain: robinhoodTestnet,
  rpcUrl: 'https://rpc.testnet.chain.robinhood.com/rpc',
  explorer: 'https://explorer.testnet.chain.robinhood.com',
} as const

// Standard v4 fee tiers with their tick spacing. Pools are discovered live by quoting each
// (hooks = zero address); nothing assumes a pool exists.
export const V4_FEE_TIERS = [
  { fee: 100, tickSpacing: 1 },
  { fee: 500, tickSpacing: 10 },
  { fee: 3000, tickSpacing: 60 },
  { fee: 10000, tickSpacing: 200 },
] as const

// The payer account spends USDG. Per-payment limits in USDG base units (6 decimals).
// cap: largest instant payment the agent may make alone. heldMax: largest payment that may be
// requested at all; anything above cap and up to heldMax waits for the owner on Bloxchain.
export const LIMITS = {
  cap: 5_000_000n,
  heldMax: 20_000_000n,
} as const

export const ENS_CHAINS = { sepolia, mainnet } as const
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com'
export const MAINNET_RPC_URL = 'https://ethereum-rpc.publicnode.com'

// ENSIP-24 data record key (ENSIP-31) and ENSIP-26 text keys
export const PAYMENT_PREFERENCE_KEY = 'payment-preference'
export const AGENT_CONTEXT_KEY = 'agent-context'
export const agentEndpointKey = (protocol: 'mcp' | 'a2a' | 'web') => `agent-endpoint[${protocol}]`

// Local anvil fork ports, one per module, so test suites can run side by side.
export const FORK_PORTS = {
  onchain: 18545,
  ens: 18546,
  agentRobinhood: 18547,
  agentSepolia: 18548,
  ledger: 18549,
  web: 18550,
} as const

// deployments/<chainId>.json is written by the setup scripts after a LIVE run only
// (never from a localhost fork). Readers import the JSON; these are its shapes.
export type TxRef = { hash: Hex; block: number }

export type RobinhoodDeployment = {
  chainId: 4663 | 46630
  account: Address // Bloxchain BasicAccount clone
  payRouter: Address
  owner: Address
  broadcaster: Address
  agent: Address
  recovery: Address
  timeLockPeriodSec: number
  cap: string // USDG base units, decimal string
  heldMax: string
  txs: Record<string, TxRef> // e.g. mint, deployPayRouter, configure, approveUsdg, fund
}

export type EnsDeployment = {
  chainId: 11155111 | 1
  payeeName: string
  payeeAddress: Address
  payeeResolver: Address // PermissionedResolver proxy serving payeeName
  payeeAgent: Address // EOA holding the EAC grant on payment-preference only
  payerName: string
  agentName: string // ENSIP-26 records live here
  agentResolver: Address
  txs: Record<string, TxRef> // e.g. registerPayee, setPreference, grantAgent, agentRecords
}
