// Publishes the payee's ENSIP-31 payment-preference record: WETH on Sepolia, then USDC on Sepolia (ERC-7930).
// --malformed: writes the same record with its last entry truncated to the malformed-demo name; ENSIP-31 says the
// whole record is then ignored, and resolvePreference must report status 'malformed'.
import type { Address, Hex } from 'viem'
import { PAYMENT_PREFERENCE_KEY, SEPOLIA } from '../../lib/config'
import { encodePaymentPreference } from '../../lib/ensip31'
import { resolvePreference } from '../../lib/ens/index'
import { publishPreference, setDataRecord } from '../../lib/ens/write'
import { assertLiveSepolia, client, link, readDeployment, saveDeployment, wallet } from './lib'

await assertLiveSepolia()
const d = readDeployment()
if (!d.payeeName || !d.malformedName) throw new Error('run scripts/ens/register.ts first')
const payee = wallet('PAYEE')
const entries: { chainId: number; token: Address | null }[] = [
  { chainId: SEPOLIA.chainId, token: SEPOLIA.tokens.WETH.address },
  { chainId: SEPOLIA.chainId, token: SEPOLIA.tokens.USDC.address },
]

async function receiptRef(hash: Hex) {
  const r = await client.getTransactionReceipt({ hash })
  return { hash, block: Number(r.blockNumber) }
}

if (process.argv.includes('--malformed')) {
  const valid = encodePaymentPreference(entries)
  const truncated = valid.slice(0, -8) as Hex // last entry loses 4 of its 20 address bytes
  const hash = await setDataRecord(payee, d.malformedName, PAYMENT_PREFERENCE_KEY, truncated)
  const p = await resolvePreference(d.malformedName, client as any)
  if (p.preference.status !== 'malformed' || p.raw?.toLowerCase() !== truncated.toLowerCase()) throw new Error('malformed record did not resolve as malformed: ' + p.preference.status)
  d.txs.setMalformed = await receiptRef(hash)
  saveDeployment(d)
  console.log(`${d.malformedName} payment-preference = ${truncated} -> ${p.preference.status} ${link(hash)}`)
} else {
  const hash = await publishPreference(payee, d.payeeName, entries)
  const p = await resolvePreference(d.payeeName, client as any)
  if (p.preference.status !== 'valid' || p.preference.entries.map(e => e.token).join() !== entries.map(e => e.token!.toLowerCase()).join())
    throw new Error('payee record does not read back as WETH then USDC')
  d.txs.setPreference = await receiptRef(hash)
  saveDeployment(d)
  console.log(`${d.payeeName} payment-preference = ${p.raw} -> ${p.preference.status} [${p.preference.entries.map(e => e.chainId + ':' + e.token).join(', ')}] ${link(hash)}`)
}
