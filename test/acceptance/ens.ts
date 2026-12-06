// Lead-owned acceptance check. Modules make it pass; they do not edit it.
import { readFileSync } from 'node:fs'
import { resolvePreference } from '../../lib/ens/index.ts'
import { SEPOLIA, DEPLOYMENT_FILES, type EnsDeployment } from '../../lib/config.ts'
import { createPublicClient, http } from 'viem'

const d = JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment
const fail = (m: string) => { console.error('ens acceptance FAILED:', m); process.exit(1) }
const ok = await resolvePreference(d.payeeName)
if (ok.preference.status !== 'valid') fail('payee record not valid: ' + ok.preference.status)
const first = ok.preference.status === 'valid' ? ok.preference.entries[0] : undefined
if (first?.chainId !== SEPOLIA.chainId || first.token?.toLowerCase() !== SEPOLIA.tokens.WETH.address.toLowerCase()) fail('first entry is not WETH on Sepolia')
if (ok.address?.toLowerCase() !== d.payeeAddress.toLowerCase()) fail('addr record != payeeAddress')
if (!ok.raw) fail('no raw record bytes')
const bad = await resolvePreference(d.malformedName)
if (bad.preference.status !== 'malformed' || !bad.raw) fail('malformed name did not resolve to a non-empty malformed record')
const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) })
for (const k of ['registerPayee', 'setPreference', 'grantAgent', 'agentUpdate', 'setMalformed', 'agentRecords']) {
  const t = d.txs[k]; if (!t) fail('missing tx ' + k)
  const r = await c.getTransactionReceipt({ hash: t.hash })
  if (r.status !== 'success') fail('tx ' + k + ' not successful')
  if (k === 'agentUpdate' && r.from.toLowerCase() !== d.payeeAgent.toLowerCase()) fail('agentUpdate not sent by payeeAgent')
}
const denied = d.txs.agentDenied; if (!denied) fail('missing tx agentDenied')
if ((await c.getTransactionReceipt({ hash: denied.hash })).status !== 'reverted') fail('agentDenied (payee agent writing a non-granted record) did not revert')
console.log('ens acceptance ok:', d.payeeName, ok.preference.status, bad.preference.status)
