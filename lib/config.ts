import type { Address, Hex } from 'viem'
import { sepolia } from 'viem/chains'

// Shared, browser-safe constants. Every address below was read from Sepolia on 2026-12-06
// (cast code / cast call against https://ethereum-sepolia-rpc.publicnode.com).
// Changes go through the lead: modules import this file, they do not edit it.

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as const

export const SEPOLIA = {
  chain: sepolia,
  chainId: 11155111,
  rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  explorer: 'https://sepolia.etherscan.io',
  // Uniswap v4 on Sepolia. Live quotes on 2026-12-06: 5 USDC -> 1.05e14 wei WETH (fee 3000/ts 60),
  // 5 USDC -> 1.06e14 wei native ETH (fee 3000/ts 60, also 100/500/10000 tiers).
  poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543' as Address,
  v4Quoter: '0x61b3f2011a92d183c7dbadbda940a7555ccf9227' as Address,
  universalRouter: '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b' as Address,
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3' as Address,
  tokens: {
    USDC: { address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as Address, decimals: 6, symbol: 'USDC' },
    WETH: { address: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14' as Address, decimals: 18, symbol: 'WETH' },
    // ERC-7930 entry with no address = the chain's native asset; v4 represents it as address(0).
    ETH: { address: ZERO_ADDRESS as Address, decimals: 18, symbol: 'ETH' },
  },
  // Bloxchain official catalog createx-v1.1.0 (node_modules/@bloxchain/contracts/official-deployed-addresses.json).
  bloxchain: {
    basicFactory: '0xd0b7fb73518a6f02a06213c909ecb9f410c48da8' as Address,
    mintGasLimit: 100_000_000n, // networks.sepolia.gas.BasicFactory.sendWithGasLimit
  },
} as const

// Standard v4 fee tiers with their tick spacing. Pools are discovered live by quoting each
// (hooks = zero address); nothing assumes a pool exists.
export const V4_FEE_TIERS = [
  { fee: 100, tickSpacing: 1 },
  { fee: 500, tickSpacing: 10 },
  { fee: 3000, tickSpacing: 60 },
  { fee: 10000, tickSpacing: 200 },
] as const

// The payer account spends USDC (6 decimals). cap: largest payment the agent may make alone.
// dailyCap: most the agent may move alone per UTC day across all instant payments (PayRouter enforces it).
// heldMax: largest payment that may be requested at all; above cap and up to heldMax it waits
// in the Bloxchain time lock until the owner approves or cancels.
export const LIMITS = {
  cap: 5_000_000n,
  dailyCap: 10_000_000n,
  heldMax: 50_000_000n,
} as const

export const SLIPPAGE_BPS = 100 // minAmountOut = live quote * (1 - 1%)

export const MAINNET_RPC_URL = 'https://ethereum-rpc.publicnode.com'

// ENSIP-24 data record key (ENSIP-31) and ENSIP-26 text keys
export const PAYMENT_PREFERENCE_KEY = 'payment-preference'
export const AGENT_CONTEXT_KEY = 'agent-context'
export const agentEndpointKey = (protocol: 'mcp' | 'a2a' | 'web') => `agent-endpoint[${protocol}]`

// Local anvil forks of Sepolia, one port per module, so test suites can run side by side.
export const FORK_PORTS = {
  onchain: 18545,
  ens: 18546,
  agent: 18547,
  ledger: 18549,
  web: 18550,
} as const

// Written by the setup scripts after a LIVE Sepolia run only (never from a fork).
export const DEPLOYMENT_FILES = {
  payer: 'deployments/payer.sepolia.json', // onchain module
  ens: 'deployments/ens.sepolia.json', // ens module
} as const

export type TxRef = { hash: Hex; block: number }

export type PayerDeployment = {
  chainId: 11155111
  account: Address // Bloxchain BasicAccount clone (governed payer account, holds the USDC)
  payRouter: Address
  previousRouters?: Address[] // routers this account used before payRouter; their Paid history stays auditable
  owner: Address
  broadcaster: Address
  agent: Address
  recovery: Address
  timeLockPeriodSec: number
  cap: string // USDC base units, decimal string
  heldMax: string
  dailyCap?: string
  txs: Record<string, TxRef> // mint, deployPayRouter, whitelist, roles, fund, heldRequest, heldApprove, rejectDirect
}

export type EnsDeployment = {
  chainId: 11155111
  payeeName: string // holds a valid ENSIP-31 record
  payeeAddress: Address
  payeeResolver: Address
  payeeAgent: Address // EOA holding the EAC grant on payment-preference only
  malformedName: string // holds a deliberately malformed ENSIP-31 record, resolves to status 'malformed'
  agentName: string // ENSIP-26 records for the payer agent
  agentResolver: Address
  txs: Record<string, TxRef> // registerPayee, setPreference, grantAgent, agentUpdate, setMalformed, agentRecords
  agents?: Record<string, AgentEvidence> // ENSIP-25: ERC-8004 entries linked both ways, keyed by ENS name
  fleet?: FleetEvidence // ENSv2 subtree of payee agents
  preferenceAgent?: Record<string, TxRef> // self-updating ENSIP-31 record: each switch the payee agent wrote
}

export type AgentEvidence = { agentId: string; agent: Address; register: TxRef; uri: TxRef; link: TxRef }

export type FleetEvidence = {
  parent: string // e.g. payable-agents.eth
  resolver: Address
  subregistry: Address // UserRegistry proxy holding the subnames
  manager: Address
  txs: Record<string, TxRef>
  agents: Record<string, { name: string; account: Address; resolver?: Address; txs: Record<string, TxRef>; agentId?: string }>
}

// One line of ledger/payments.jsonl. hash = keccak256 of the canonical JSON of every other field
// (prevHash included), so editing or dropping a line breaks the chain; a line dropped from the end keeps it
// valid, and lib/ledger/audit.ts catches that by matching every on-chain payment back to an entry.
export type LedgerEntry = {
  seq: number
  ts: string // ISO time
  prevHash: Hex
  hash: Hex
  kind: 'pay' | 'held-request' | 'held-approve' | 'held-cancel' | 'rejected'
  name: string // payee ENS name as asked
  node: Hex
  recordRaw: Hex | null // ENSIP-31 bytes read at decision time
  recordStatus: 'valid' | 'malformed' | 'empty'
  recipient: Address
  tokenIn: Address
  tokenOut: Address
  amountIn: string
  quoteOut: string
  minAmountOut: string
  pool: { fee: number; tickSpacing: number; hooks: Address }
  txHash: Hex | null
  block: number | null
  status: 'settled' | 'held' | 'approved' | 'cancelled' | 'reverted'
  amountOut: string | null // from the Paid event, null until settled
  bloxTxId: string | null // Bloxchain txId for held payments
}
