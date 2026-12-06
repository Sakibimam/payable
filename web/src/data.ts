import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { erc20Abi, formatUnits, parseUnits, type Address, type Hex } from 'viem'
import { SEPOLIA, LIMITS, ZERO_ADDRESS, type LedgerEntry } from '../../lib/config'
import { findResolver, resolveAgentRecords, resolvePreference, resolveText, type ResolvedPreference } from '../../lib/ens/index'
import { verifyAgentLink, type AgentLink } from '../../lib/ens/ensip25'
import { resolveOwnedAccounts } from '../../lib/ens/ensip28'
import { subnameStatus } from '../../lib/ens/fleet'
import { decideEntries, parseTarget, PAYMENT_TARGET_KEY } from '../../lib/ens/prefs-agent'
import { modeFor, planPayment, sepoliaClient, type Plan } from '../../lib/agent/index'
import { loadPayer } from '../../lib/blox/read'
import { payRouterAbi } from '../../lib/abi/payRouter'
import { verifyChain } from '../../lib/ledger/chain'
import ensDeployment from '../../deployments/ens.sepolia.json'
import ledgerRaw from '../../ledger/payments.jsonl?raw'

export const client = sepoliaClient()
export const payer = loadPayer()
export const ens = ensDeployment
export const USDC = SEPOLIA.tokens.USDC
export const ledger = ledgerRaw.split('\n').filter(Boolean).map(l => JSON.parse(l) as LedgerEntry)
export const chainCheck = verifyChain(ledger)
export const ledgerBlock = Math.max(0, ...ledger.map(e => e.block ?? 0))
export const caps = {
  cap: Number(formatUnits(LIMITS.cap, 6)),
  daily: Number(formatUnits(LIMITS.dailyCap, 6)),
  max: Number(formatUnits(LIMITS.heldMax, 6)),
}

export const lc = (s: string) => s.toLowerCase()
export const short = (a: string, n = 4) => a.slice(0, 2 + n) + '..' + a.slice(-n)
export const txUrl = (h: string) => `${SEPOLIA.explorer}/tx/${h}`
export const addrUrl = (a: string) => `${SEPOLIA.explorer}/address/${a}`
export const tokenOf = (a: string | null) => Object.values(SEPOLIA.tokens).find(t => lc(t.address) === lc(a ?? ZERO_ADDRESS)) ?? { symbol: short(a ?? ''), decimals: 18, address: a }
export function amt(v: bigint | string, token: string | null) {
  const t = tokenOf(token)
  const n = Number(formatUnits(BigInt(v), t.decimals))
  return (n < 0.001 ? n.toPrecision(3) : n.toLocaleString('en-US', { maximumFractionDigits: 6 })) + ' ' + t.symbol
}
export const when = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

// ERC-7930 fields of one ENSIP-31 entry, in byte order, so the record reads as it sits on-chain.
export function fields(raw: Hex) {
  const h = raw.slice(2)
  const at = (i: number, n: number) => h.slice(i * 2, (i + n) * 2)
  const refLen = parseInt(at(4, 1), 16)
  const addrLen = parseInt(at(5 + refLen, 1), 16)
  return [
    { k: 'version', v: at(0, 2), note: '' },
    { k: 'chain type', v: at(2, 2), note: at(2, 2) === '0000' ? 'eip155' : '' },
    { k: 'ref len', v: at(4, 1), note: '' },
    { k: 'chain id', v: at(5, refLen), note: refLen ? String(parseInt(at(5, refLen), 16)) : 'any' },
    { k: 'addr len', v: at(5 + refLen, 1), note: '' },
    { k: 'token', v: at(6 + refLen, addrLen), note: addrLen ? tokenOf('0x' + at(6 + refLen, addrLen)).symbol : 'native' },
  ]
}

export type ApiQuote = { routing: string; amountOut: string; requestId: string; hops: string[]; origin: string; quotedAt: string; latencyMs: number } | { error: string }
export type Zone = 'instant' | 'held' | 'refused'

const validAmount = (s: string) => /^\d+(\.\d{1,6})?$/.test(s) && Number(s) > 0

/** One live console shared by the slip and every stage fragment: record, plan, Trading API quote, balances. */
export function useConsole() {
  const [name, setName] = useState(ensDeployment.payeeName)
  const [amount, setAmount] = useState('1')
  const [rec, setRec] = useState<ResolvedPreference | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [api, setApi] = useState<ApiQuote | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(true)
  const [bal, setBal] = useState<bigint | null>(null)
  const [left, setLeft] = useState<bigint | null>(null)
  const ticket = useRef(0)

  const refreshBal = useCallback(() => {
    client.readContract({ address: USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payer.account as Address] }).then(setBal, () => {})
    client.readContract({ address: payer.payRouter, abi: payRouterAbi, functionName: 'remainingToday' }).then(setLeft, () => {})
  }, [])
  useEffect(refreshBal, [refreshBal])

  useEffect(() => {
    const n = name.trim()
    if (!n) { setRec(null); return }
    const id = ++ticket.current
    const t = setTimeout(() => {
      resolvePreference(n, client).then(r => { if (id === ticket.current) setRec(r) }, e => { if (id === ticket.current) { setRec(null); setErr(String(e.shortMessage ?? e.message ?? e)) } })
    }, 350)
    return () => clearTimeout(t)
  }, [name])

  const amountOk = validAmount(amount.trim())
  useEffect(() => {
    const n = name.trim()
    setApi(null)
    if (!n || !amountOk) { setPlan(null); setBusy(false); return }
    let live = true
    setBusy(true); setErr('')
    const t = setTimeout(async () => {
      try {
        const p = await planPayment({ name: n, amount: amount.trim(), token: 'USDC' }, client)
        if (!live) return
        setPlan(p)
        if (p.mode !== 'refused' && lc(p.tokenOut) !== lc(p.tokenIn)) {
          fetch(`/api/quote?tokenOut=${p.tokenOut}&amount=${p.amountIn}&origin=${p.mode === 'held' ? 'human_mediated' : 'autonomous'}`).then(r => r.json()).then(j => live && setApi(j), e => live && setApi({ error: String(e) }))
        }
      } catch (x: any) { if (live) { setPlan(null); setErr(x.shortMessage ?? x.message ?? String(x)) } }
      finally { if (live) setBusy(false) }
    }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [name, amount, amountOk])

  const zone: Zone | null = useMemo(() => {
    if (!amountOk) return null
    return modeFor(parseUnits(amount.trim(), 6), left ?? undefined).mode
  }, [amount, amountOk, left])

  return { name, setName, amount, setAmount, amountOk, rec, plan, api, err, busy, bal, left, zone, refreshBal }
}
export type Console = ReturnType<typeof useConsole>

// ---- ENS fleet and preference agent: live reads of the deployed subtree and the payee's goal ----
export type DeployedAgent = { name: string; account: string; agentId?: string; resolver?: string; txs: Record<string, { hash: string; block: number }> }
export type LiveAgent = {
  resolver: string | null; records: Record<string, string>; link: AgentLink
  accounts: Awaited<ReturnType<typeof resolveOwnedAccounts>>; status: number
}
export const fleet = ensDeployment.fleet
export const deployedAgents = Object.entries(fleet.agents as Record<string, DeployedAgent>).map(([label, a]) => ({ label, ...a }))

/** Reads every fleet subname from Sepolia: ENSIP-26 records, the ENSIP-25 link both ways, ENSIP-28 accounts, registry status. */
export function useFleet() {
  const [state, setState] = useState<{ live: Record<string, LiveAgent>; block: bigint } | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    ;(async () => {
      const block = await client.getBlockNumber()
      const reads = await Promise.all(deployedAgents.map(async a => {
        const [resolver, records, link, accounts, status] = await Promise.all([
          findResolver(a.name, client), resolveAgentRecords(a.name, client), verifyAgentLink(a.name, client),
          resolveOwnedAccounts(a.name, SEPOLIA.chainId, client).catch(() => []), subnameStatus(client, fleet.subregistry as Address, a.label),
        ])
        return [a.label, { resolver, records, link, accounts, status }] as const
      }))
      if (live) setState({ live: Object.fromEntries(reads), block })
    })().catch(e => live && setErr(e.shortMessage ?? e.message ?? String(e)))
    return () => { live = false }
  }, [])
  return { ...state, err }
}

export type PrefState = { target: bigint | null; targetText: string; balance: bigint; rec: ResolvedPreference; block: bigint }
/** The payee goal (text record payment-target on maya.eth), the payee's live WETH balance and the record the agent keeps in step with them. */
export function usePrefAgent() {
  const [state, setState] = useState<PrefState | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    let live = true
    ;(async () => {
      const [targetText, rec, block] = await Promise.all([resolveText(ensDeployment.payeeName, PAYMENT_TARGET_KEY, client), resolvePreference(ensDeployment.payeeName, client), client.getBlockNumber()])
      if (!rec.address) throw new Error(ensDeployment.payeeName + ' has no addr record')
      const balance = await client.readContract({ address: SEPOLIA.tokens.WETH.address, abi: erc20Abi, functionName: 'balanceOf', args: [rec.address] })
      if (live) setState({ target: parseTarget(targetText), targetText, balance, rec, block })
    })().catch(e => live && setErr(e.shortMessage ?? e.message ?? String(e)))
    return () => { live = false }
  }, [])
  return { state, err }
}
export const wethUnits = (v: bigint) => formatUnits(v, SEPOLIA.tokens.WETH.decimals)
export { decideEntries }
