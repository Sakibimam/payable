// The payee agent's pass over maya.eth. Sets nothing the agent was not granted: the payee (name owner) sets the goal,
// the agent (EAC grant on payment-preference only) rewrites the record.
// usage: pnpm ens:prefs [--target <WETH decimal>]   (--target: the payee writes payment-target first)
import { formatUnits, type Hex } from 'viem'
import { SEPOLIA } from '../../lib/config'
import { PAYMENT_TARGET_KEY, reconcilePreference } from '../../lib/ens/prefs-agent'
import { setAgentRecords } from '../../lib/ens/write'
import { arg, assertLiveSepolia, client, link, readDeployment, saveDeployment, wallet } from './lib'

await assertLiveSepolia()
const d = readDeployment()
if (!d.payeeName) throw new Error('run register.ts first')
const target = arg('--target')
if (target) console.log(`payee sets ${PAYMENT_TARGET_KEY} = ${target} WETH ${link(await setAgentRecords(wallet('PAYEE'), d.payeeName, { [PAYMENT_TARGET_KEY]: target }))}`)
const r = await reconcilePreference(wallet('PAYEE_AGENT'), { name: d.payeeName })
const w = (v: bigint) => formatUnits(v, SEPOLIA.tokens.WETH.decimals)
console.log(`${d.payeeName} holds ${w(r.balance)} WETH, goal ${r.target === null ? 'unset' : w(r.target)} WETH -> ${r.entries ? r.entries.map(e => e.token === SEPOLIA.tokens.WETH.address ? 'WETH' : 'USDC').join(' then ') : 'record left alone'}`)
if (r.changed && r.hash) {
  const rc = await client.getTransactionReceipt({ hash: r.hash })
  d.preferenceAgent = { ...d.preferenceAgent, ['update-' + (Object.keys(d.preferenceAgent ?? {}).length + 1)]: { hash: r.hash as Hex, block: Number(rc.blockNumber) } }
  saveDeployment(d)
  console.log('payee agent rewrote payment-preference', link(r.hash))
} else console.log('record already matches the goal: no write')
