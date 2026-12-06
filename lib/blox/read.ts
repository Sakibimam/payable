import { createPublicClient, http, type Address, type PublicClient } from 'viem'
import { buildMetaTxTypedData } from '@bloxchain/sdk'
import payer from '../../deployments/payer.sepolia.json' with { type: 'json' }
import { SEPOLIA, type PayerDeployment } from '../config'
import type { PayParams } from '../abi/payRouter'
import { EXEC, TX_STATUS, accountAbi, buildDecisionMetaTx, decodePayParams } from './governance'

// Browser-safe reads of the governed payer account (web UI, MCP server, tests). No keys, no fs.

/** Every router this account has paid through, current first. */
export const payRouters = (d: PayerDeployment = loadPayer()) => [d.payRouter, ...(d.previousRouters ?? [])].map((a) => a.toLowerCase())

export function loadPayer(): PayerDeployment {
  const d = payer as unknown as PayerDeployment
  if (d.chainId !== SEPOLIA.chainId || !d.account || !d.payRouter || !d.owner) {
    throw new Error('deployments/payer.sepolia.json is incomplete: run pnpm blox:setup')
  }
  return d
}

const defaultClient = () => createPublicClient({ chain: SEPOLIA.chain, transport: http(SEPOLIA.rpcUrl) }) as PublicClient

export type HeldPayment = {
  bloxTxId: bigint
  router: Address
  params: PayParams
  requester: Address
  releaseTime: number
  status: 'pending' | 'approved' | 'cancelled'
}

const STATUS_MAP: Partial<Record<(typeof TX_STATUS)[number], HeldPayment['status']>> = {
  PENDING: 'pending',
  COMPLETED: 'approved',
  CANCELLED: 'cancelled',
}

const PAGE = 1000n

// Every PayRouter.payHeld request the account has recorded, oldest first. Records whose execution
// failed on approval are left out: they neither paid nor stayed pending.
export async function listHeld(client: PublicClient = defaultClient()): Promise<HeldPayment[]> {
  const d = loadPayer()
  const routers = payRouters(d)
  const out: HeldPayment[] = []
  for (let from = 1n; ; from += PAGE) {
    // History is role-gated on-chain; read it as the owner (eth_call sender, no signature).
    const page = (await client.readContract({
      address: d.account,
      abi: accountAbi,
      functionName: 'getTransactionHistory',
      args: [from, from + PAGE - 1n],
      account: d.owner,
    })) as any[]
    for (const r of page) {
      if (!routers.includes(r.params.target.toLowerCase())) continue
      if (r.params.executionSelector.toLowerCase() !== EXEC.payHeld) continue
      const status = STATUS_MAP[TX_STATUS[Number(r.status)]]
      if (!status) continue
      out.push({
        bloxTxId: r.txId,
        router: r.params.target,
        params: decodePayParams(r.params.executionParams),
        requester: r.params.requester,
        releaseTime: Number(r.releaseTime),
        status,
      })
    }
    if (BigInt(page.length) < PAGE) return out
  }
}

// EIP-712 typed data the OWNER wallet signs to approve or cancel a held payment. The account builds
// the record and nonce itself; relayOwnerDecision (lib/blox/write.ts) submits the signature.
export async function buildOwnerDecision(bloxTxId: bigint, action: 'approve' | 'cancel', client: PublicClient = defaultClient()) {
  const d = loadPayer()
  const unsigned = await buildDecisionMetaTx(client, d.account, bloxTxId, action, d.owner)
  return buildMetaTxTypedData(unsigned as any, d.account, SEPOLIA.chainId)
}
