// Lead-owned acceptance check. Modules make it pass; they do not edit it.
import { readFileSync } from 'node:fs'
import { createPublicClient, http, parseEventLogs } from 'viem'
import { planPayment } from '../../lib/agent/index.ts'
import { SEPOLIA, DEPLOYMENT_FILES, type EnsDeployment, type PayerDeployment, type LedgerEntry } from '../../lib/config.ts'
import { payRouterAbi } from '../../lib/abi/payRouter.ts'

const fail = (m: string) => { console.error('agent acceptance FAILED:', m); process.exit(1) }
const ens = JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment
const payer = JSON.parse(readFileSync(DEPLOYMENT_FILES.payer, 'utf8')) as PayerDeployment
const lc = (s?: string | null) => (s ?? '').toLowerCase()

const small = await planPayment({ name: ens.payeeName, amount: '1', token: 'USDC' })
if (small.mode !== 'instant') fail('1 USDC should be instant, got ' + small.mode)
if (lc(small.recipient) !== lc(ens.payeeAddress)) fail('recipient != payee addr record')
if (lc(small.tokenOut) !== lc(SEPOLIA.tokens.WETH.address)) fail('tokenOut != WETH (record first entry)')
if (!(small.quoteOut > 0n) || !(small.minAmountOut > 0n) || small.minAmountOut > small.quoteOut) fail('bad live quote / minAmountOut')
if ((await planPayment({ name: ens.payeeName, amount: '30', token: 'USDC' })).mode !== 'held') fail('30 USDC should be held')
if ((await planPayment({ name: ens.payeeName, amount: '60', token: 'USDC' })).mode !== 'refused') fail('60 USDC should be refused')
const bad = await planPayment({ name: ens.malformedName, amount: '1', token: 'USDC' })
if (bad.recordStatus !== 'malformed' || lc(bad.tokenOut) !== lc(SEPOLIA.tokens.USDC.address)) fail('malformed record must be ignored (pay USDC to addr)')

const entries = readFileSync('ledger/payments.jsonl', 'utf8').trim().split('\n').map(l => JSON.parse(l) as LedgerEntry)
const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) })
const settled = [...entries].reverse().find(e => e.kind === 'pay' && e.status === 'settled' && lc(e.tokenOut) === lc(SEPOLIA.tokens.WETH.address) && lc(e.recipient) === lc(ens.payeeAddress) && e.name === ens.payeeName)
if (!settled?.txHash) fail('no settled live WETH payment to the payee in ledger')
const r = await c.getTransactionReceipt({ hash: settled!.txHash! })
const paid = parseEventLogs({ abi: payRouterAbi, logs: r.logs.filter(l => lc(l.address) === lc(payer.payRouter)), eventName: 'Paid' })
if (r.status !== 'success' || paid.length !== 1 || lc(paid[0].args.recipient) !== lc(ens.payeeAddress) || paid[0].args.amountOut.toString() !== settled!.amountOut) fail('ledger payment not matched by on-chain Paid event')
if (!entries.some(e => e.kind === 'held-request' && e.bloxTxId)) fail('no held-request entry with a Bloxchain txId')
console.log('agent acceptance ok:', settled!.txHash)
