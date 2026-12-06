// POST /api/relay {typedData, signature}: the payer account's OWNER signs an approve or cancel of a held
// payment in their wallet; this function checks the signer is the on-chain owner and the typed data is
// the account's own record, then the BROADCASTER submits it. It cannot create, change or redirect a payment.
import { z } from 'zod'
import { relayOwnerDecision } from '../lib/blox/write'
import { SEPOLIA } from '../lib/config'

const hex = z.string().regex(/^0x[0-9a-fA-F]*$/)
const Body = z.object({
  signature: hex.length(132),
  typedData: z.object({
    domain: z.object({ verifyingContract: hex.length(42) }).passthrough(),
    message: z.object({
      txRecord: z.object({ txId: z.union([z.string(), z.number()]) }).passthrough(),
      params: z.object({ action: z.union([z.string(), z.number()]), chainId: z.union([z.string(), z.number()]) }).passthrough(),
    }).passthrough(),
    types: z.record(z.string(), z.any()),
    primaryType: z.string(),
  }),
})

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  let body = req.body
  if (typeof body === 'string') { try { body = JSON.parse(body) } catch { body = undefined } }
  const parsed = Body.safeParse(body)
  if (!parsed.success) return res.status(400).json({ error: 'expected {typedData, signature} from the owner wallet', issues: parsed.error.issues.slice(0, 5) })
  if (Number(parsed.data.typedData.message.params.chainId) !== SEPOLIA.chainId) return res.status(400).json({ error: 'typed data is not for Sepolia' })
  try {
    const r = await relayOwnerDecision(parsed.data.typedData, parsed.data.signature as `0x${string}`)
    return res.status(200).json({ txHash: r.txHash, block: r.block, explorer: `${SEPOLIA.explorer}/tx/${r.txHash}` })
  } catch (e: any) {
    return res.status(422).json({ error: String(e?.shortMessage ?? e?.message ?? e).slice(0, 400) })
  }
}
