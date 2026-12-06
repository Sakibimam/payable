// pnpm pay "pay alice.eth 1 USDC" [--dry-run]
// pnpm pay approve <bloxTxId> [--via <web url>] | pnpm pay cancel <bloxTxId> (owner decisions on held payments)
import { existsSync } from 'node:fs'
if (existsSync('.env')) process.loadEnvFile('.env')
const { planPayment, toJson } = await import('../../lib/agent/index')

const args = process.argv.slice(2)
const dry = args.includes('--dry-run')
const via = args.includes('--via') ? args[args.indexOf('--via') + 1] : undefined
const words = args.filter((a, i) => a !== '--dry-run' && a !== '--via' && args[i - 1] !== '--via').join(' ').trim().split(/\s+/)
const exec = () => import('../../lib/agent/execute')
const show = (v: unknown) => console.log(JSON.stringify(toJson(v), null, 2))

if (words[0] === 'approve' || words[0] === 'cancel') {
  if (!/^\d+$/.test(words[1] ?? '')) throw new Error('usage: pnpm pay approve|cancel <bloxTxId>')
  const { approveHeldPayment, cancelHeldPayment, explorerTx } = await exec()
  const e = await (words[0] === 'approve' ? approveHeldPayment : cancelHeldPayment)(BigInt(words[1]), { relayUrl: via })
  show(e); console.log(explorerTx(e.txHash!))
} else {
  const m = words.join(' ').match(/^(?:pay\s+)?(\S+)\s+([\d.]+)\s*(USDC)?$/i)
  if (!m) throw new Error('usage: pnpm pay "pay <name> <amount> USDC" [--dry-run]')
  const plan = await planPayment({ name: m[1], amount: m[2], token: 'USDC' })
  show(plan)
  if (!dry) {
    const { executePlan, explorerTx } = await exec()
    const e = await executePlan(plan)
    show(e)
    if (e.txHash) console.log(explorerTx(e.txHash))
    if (plan.mode === 'refused') process.exit(2)
  }
}
