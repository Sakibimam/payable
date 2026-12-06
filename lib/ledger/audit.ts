import { parseEventLogs, type Hex, type PublicClient } from 'viem'
import { ENGINE_BLOX_EVENTS_ABI } from '@bloxchain/sdk'
import type { LedgerEntry, PayerDeployment } from '../config'
import { payRouterAbi } from '../abi/payRouter'
import { EXEC, TX_STATUS, accountAbi } from '../blox/governance'
import { loadPayer, payRouters } from '../blox/read'
import { verifyChain } from './chain'

// Two-way audit of ledger/payments.jsonl against Sepolia.
//  forward:  every entry with a txHash is checked against its receipt (status, block, Paid event, amounts, Bloxchain txId).
//  backward: every Paid event any of the account's routers ever emitted, and every payHeld request in the account's
//            history, must have its ledger entry. The only payments allowed without one are the setup script's own
//            demo transactions, named in deployments/payer.sepolia.json (listed as exceptions in the output).
// The backward pass is what catches entries dropped from the end of the ledger, which the hash chain alone cannot.

const lc = (s: string) => s.toLowerCase()
export type Check = { what: string; ok: boolean; reason: string }
export type Audit = { ok: boolean; entries: number; chain: ReturnType<typeof verifyChain>; checks: Check[]; exceptions: string[] }

function bloxEvents(logs: any[], account: string) {
  return parseEventLogs({ abi: ENGINE_BLOX_EVENTS_ABI as any, logs, eventName: 'TransactionEvent' })
    .filter((l: any) => lc(l.address) === lc(account))
    .map((l: any) => ({ txId: l.args.txId as bigint, status: TX_STATUS[Number(l.args.status)] }))
}

export async function auditLedger(entries: LedgerEntry[], c: PublicClient, d: PayerDeployment = loadPayer()): Promise<Audit> {
  const chain = verifyChain(entries)
  const routers = payRouters(d)
  const checks: Check[] = []
  const add = (what: string, reason: string) => checks.push({ what, ok: !reason, reason: reason || 'matches chain' })
  const setupHashes = new Set(Object.values(d.txs).map((t) => lc(t.hash)))

  // forward
  for (const e of entries) {
    const what = `seq ${e.seq} ${e.kind}`
    if (!e.txHash) { add(what, e.kind === 'rejected' ? '' : 'no transaction'); continue }
    const r = await c.getTransactionReceipt({ hash: e.txHash })
    const paid = parseEventLogs({ abi: payRouterAbi, eventName: 'Paid', logs: r.logs.filter((l) => routers.includes(lc(l.address))) })
    const blox = bloxEvents(r.logs, d.account)
    let reason = ''
    if (r.status !== 'success') reason = 'receipt reverted'
    else if (Number(r.blockNumber) !== e.block) reason = `block ${r.blockNumber} != ${e.block}`
    else if (e.bloxTxId !== null && !blox.some((b) => b.txId.toString() === e.bloxTxId)) reason = `no Bloxchain event for tx ${e.bloxTxId}`
    else if (e.amountOut !== null) {
      const p = paid[0]?.args
      if (paid.length !== 1 || p!.amountOut.toString() !== e.amountOut || p!.amountIn.toString() !== e.amountIn ||
        lc(p!.recipient) !== lc(e.recipient) || lc(p!.tokenOut) !== lc(e.tokenOut) || p!.held !== (e.kind === 'held-approve'))
        reason = 'Paid event does not match entry'
    } else if (paid.length) reason = 'unexpected Paid event'
    add(what, reason)
  }

  // backward 1: every Paid event of every router this account used
  const exceptions: string[] = []
  const fromBlock = BigInt(d.txs.mint?.block ?? 0)
  for (const router of routers) {
    const logs = await c.getContractEvents({ address: router as Hex, abi: payRouterAbi, eventName: 'Paid', fromBlock, toBlock: 'latest' })
    for (const l of logs) {
      const a = l.args as any
      const what = `Paid ${l.transactionHash}`
      const e = entries.find((x) => x.txHash && lc(x.txHash) === lc(l.transactionHash!))
      if (!e) {
        if (setupHashes.has(lc(l.transactionHash!))) { exceptions.push(`${what} (setup payment in deployments/payer.sepolia.json)`); continue }
        add(what, 'on-chain payment has no ledger entry')
      } else if (e.amountIn !== a.amountIn.toString() || e.amountOut !== a.amountOut.toString() || e.kind !== (a.held ? 'held-approve' : 'pay')) {
        add(what, `ledger seq ${e.seq} disagrees with the event`)
      } else add(what, '')
    }
  }

  // backward 2: every payHeld request in the account history, with its decision
  const setupIds = new Set<string>()
  for (const t of Object.values(d.txs)) {
    const r = await c.getTransactionReceipt({ hash: t.hash })
    for (const b of bloxEvents(r.logs, d.account)) setupIds.add(b.txId.toString())
  }
  const PAGE = 1000n
  for (let from = 1n; ; from += PAGE) {
    const page = (await c.readContract({ address: d.account, abi: accountAbi, functionName: 'getTransactionHistory', args: [from, from + PAGE - 1n], account: d.owner })) as any[]
    for (const h of page) {
      if (lc(h.params.executionSelector) !== EXEC.payHeld || !routers.includes(lc(h.params.target))) continue
      const id = h.txId.toString()
      const status = TX_STATUS[Number(h.status)]
      const what = `Bloxchain held #${id} ${status}`
      if (setupIds.has(id)) { exceptions.push(`${what} (setup payment in deployments/payer.sepolia.json)`); continue }
      const mine = entries.filter((x) => x.bloxTxId === id)
      const need = status === 'COMPLETED' ? 'held-approve' : status === 'CANCELLED' ? 'held-cancel' : null
      if (!mine.some((x) => x.kind === 'held-request')) add(what, 'held request has no ledger entry')
      else if (need && !mine.some((x) => x.kind === need)) add(what, `decision has no ${need} entry (run pnpm ledger:sync)`)
      else add(what, '')
    }
    if (BigInt(page.length) < PAGE) break
  }

  const ok = chain.ok && entries.length > 0 && checks.every((x) => x.ok)
  return { ok, entries: entries.length, chain, checks, exceptions }
}
