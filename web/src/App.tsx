import { useEffect, useMemo, useState } from 'react'
import { createWalletClient, custom, erc20Abi, formatUnits, type Address, type Hex } from 'viem'
import { SEPOLIA, LIMITS, ZERO_ADDRESS, type LedgerEntry } from '../../lib/config'
import { resolvePreference, type ResolvedPreference } from '../../lib/ens/index'
import { planPayment, sepoliaClient, toJson, type Plan } from '../../lib/agent/index'
import { loadPayer, listHeld, buildOwnerDecision, type HeldPayment } from '../../lib/blox/read'
import { payRouterAbi } from '../../lib/abi/payRouter'
import { verifyChain } from '../../lib/ledger/chain'
import ensDeployment from '../../deployments/ens.sepolia.json'
import ledgerRaw from '../../ledger/payments.jsonl?raw'

const client = sepoliaClient()
const payer = loadPayer()
const USDC = SEPOLIA.tokens.USDC
const ledger = ledgerRaw.split('\n').filter(Boolean).map(l => JSON.parse(l) as LedgerEntry)
const chainCheck = verifyChain(ledger)
const ledgerBlock = Math.max(0, ...ledger.map(e => e.block ?? 0))

const lc = (s: string) => s.toLowerCase()
const short = (a: string, n = 4) => a.slice(0, 2 + n) + '..' + a.slice(-n)
const tx = (h: string) => `${SEPOLIA.explorer}/tx/${h}`
const addr = (a: string) => `${SEPOLIA.explorer}/address/${a}`
const tokenOf = (a: string | null) => Object.values(SEPOLIA.tokens).find(t => lc(t.address) === lc(a ?? ZERO_ADDRESS)) ?? { symbol: short(a ?? ''), decimals: 18, address: a }
const amt = (v: bigint | string, token: string | null) => {
  const t = tokenOf(token)
  const n = Number(formatUnits(BigInt(v), t.decimals))
  return (n < 0.001 ? n.toPrecision(3) : n.toLocaleString('en-US', { maximumFractionDigits: 6 })) + ' ' + t.symbol
}

// ERC-7930 fields of one ENSIP-31 entry, in byte order, so the record can be read as it sits on-chain.
function fields(raw: Hex) {
  const h = raw.slice(2)
  const at = (i: number, n: number) => h.slice(i * 2, (i + n) * 2)
  const refLen = parseInt(at(4, 1), 16)
  const addrLen = parseInt(at(5 + refLen, 1), 16)
  return [
    { k: 'version', v: at(0, 2) },
    { k: 'chain type', v: at(2, 2), note: at(2, 2) === '0000' ? 'eip155' : '' },
    { k: 'ref len', v: at(4, 1) },
    { k: 'chain id', v: at(5, refLen), note: refLen ? String(parseInt(at(5, refLen), 16)) : 'any' },
    { k: 'addr len', v: at(5 + refLen, 1) },
    { k: 'token', v: at(6 + refLen, addrLen), note: addrLen ? tokenOf('0x' + at(6 + refLen, addrLen)).symbol : 'native' },
  ]
}

function Record({ r }: { r: ResolvedPreference }) {
  const p = r.preference
  return (
    <div className="record">
      <div className="kv"><span>addr</span><a href={addr(r.address ?? '')} target="_blank" rel="noreferrer">{r.address ?? 'none'}</a></div>
      <div className="kv"><span>resolver</span><a href={addr(r.resolver ?? '')} target="_blank" rel="noreferrer">{r.resolver ?? 'none'}</a></div>
      <div className={'verdict v-' + p.status}>payment-preference: {p.status}{p.status === 'malformed' ? ' (ignored as a whole, payee gets USDC at addr)' : ''}</div>
      {p.status === 'valid' ? p.entries.map((e, i) => (
        <div className="entry" key={i}>
          <div className="rank">{i + 1}</div>
          <div className="bytes">{fields(e.raw).map(f => (
            <div className="field" key={f.k}><code>{f.v || '..'}</code><small>{f.k}</small>{f.note && <b>{f.note}</b>}</div>
          ))}</div>
        </div>
      )) : r.raw && <div className="rawline"><code>{r.raw}</code></div>}
    </div>
  )
}

function Route({ plan }: { plan: Plan }) {
  const swap = lc(plan.tokenOut) !== lc(plan.tokenIn)
  const [api, setApi] = useState<{ routing: string; amountOut: string; requestId: string; hops: string[] } | { error: string } | null>(null)
  useEffect(() => {
    setApi(null)
    if (!swap) return
    fetch(`/api/quote?tokenOut=${plan.tokenOut}&amount=${plan.amountIn}`).then(r => r.json()).then(setApi, e => setApi({ error: String(e) }))
  }, [plan.tokenOut, plan.amountIn.toString()])
  return (
    <div className={'route m-' + plan.mode}>
      <div className="stamp">{plan.mode}</div>
      <ol>
        <li><b>{amt(plan.amountIn, plan.tokenIn)}</b><span>from governed account {short(payer.account)}</span></li>
        <li>{swap ? <><b>Uniswap v4 pool, fee {plan.pool.fee / 10_000}%</b><span>live quote {amt(plan.quoteOut, plan.tokenOut)}, floor {amt(plan.minAmountOut, plan.tokenOut)}</span></> : <><b>no swap</b><span>record asks for the asset sent</span></>}</li>
        {swap && api && ('routing' in api ? <li><b>Uniswap Trading API: {api.routing}</b><span>{amt(BigInt(api.amountOut), plan.tokenOut)} via {api.hops.join(', ')}, request {api.requestId.slice(0, 8)}</span></li> : null)}
        <li><b>{amt(plan.quoteOut, plan.tokenOut)}</b><span>to {plan.name} at {short(plan.recipient)}</span></li>
      </ol>
      {plan.reason && <p className="reason">{plan.reason}</p>}
      <p className="pin">read at Sepolia block {plan.block}</p>
    </div>
  )
}

function Limits({ amount }: { amount: number }) {
  const cap = Number(formatUnits(LIMITS.cap, 6)), max = Number(formatUnits(LIMITS.heldMax, 6))
  const pos = Math.min(amount / max, 1) * 100
  return (
    <div className="limits" aria-label="payment limits">
      <div className="band instant" style={{ width: (cap / max) * 100 + '%' }}>instant up to {cap}</div>
      <div className="band held">owner approves up to {max}</div>
      {amount > 0 && <div className="needle" style={{ left: pos + '%' }} />}
    </div>
  )
}

function Held({ onDone }: { onDone: () => void }) {
  const [rows, setRows] = useState<HeldPayment[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<string>('')
  const load = () => listHeld(client).then(r => setRows(r.reverse()), e => setErr(String(e.message ?? e)))
  useEffect(() => { load() }, [])
  async function decide(id: bigint, action: 'approve' | 'cancel') {
    setErr(''); setBusy(id + action)
    try {
      const eth = (window as any).ethereum
      if (!eth) throw new Error('connect the owner wallet (an injected wallet holding ' + short(payer.owner) + ')')
      const wallet = createWalletClient({ chain: SEPOLIA.chain, transport: custom(eth) })
      const [who] = await wallet.requestAddresses()
      if (lc(who) !== lc(payer.owner)) throw new Error(`connected ${short(who)}, the account owner is ${short(payer.owner)}`)
      const typed = await buildOwnerDecision(id, action, client)
      const signature = await wallet.signTypedData({ ...(typed as any), account: who })
      const res = await fetch('/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toJson({ typedData: typed, signature })) })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'relay failed')
      await load(); onDone()
    } catch (e: any) { setErr(e.shortMessage ?? e.message ?? String(e)) } finally { setBusy('') }
  }
  return (
    <section className="held card">
      <h2>Time lock queue <small>Bloxchain account {short(payer.account)}</small></h2>
      {err && <p className="err">{err}</p>}
      {!rows ? <p className="muted">reading account history from Sepolia</p> : (
        <table>
          <thead><tr><th>#</th><th>pay</th><th>to</th><th>asset out</th><th>release</th><th>state</th><th /></tr></thead>
          <tbody>{rows.map(h => (
            <tr key={String(h.bloxTxId)}>
              <td>{String(h.bloxTxId)}</td>
              <td>{amt(h.params.amountIn, USDC.address)}</td>
              <td><a href={addr(h.params.recipient)} target="_blank" rel="noreferrer">{short(h.params.recipient)}</a></td>
              <td>{tokenOf(h.params.tokenOut).symbol}</td>
              <td>{new Date(h.releaseTime * 1000).toISOString().slice(0, 16).replace('T', ' ')}</td>
              <td><span className={'tag t-' + h.status}>{h.status}</span></td>
              <td>{h.status === 'pending' && <>
                <button disabled={!!busy} onClick={() => decide(h.bloxTxId, 'approve')}>{busy === h.bloxTxId + 'approve' ? 'signing' : 'approve'}</button>
                <button className="ghost" disabled={!!busy} onClick={() => decide(h.bloxTxId, 'cancel')}>cancel</button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  )
}

function Ledger() {
  return (
    <section className="ledger card">
      <h2>Payment ledger <small className={chainCheck.ok ? 'ok' : 'bad'}>{chainCheck.ok ? `hash chain verifies in this browser, ${ledger.length} entries through block ${ledgerBlock}` : 'hash chain broken at seq ' + chainCheck.seq}</small></h2>
      <ol>{ledger.map(e => (
        <li key={e.seq}>
          <div className="link"><code>{e.prevHash.slice(0, 10)}</code><span>→</span><code>{e.hash.slice(0, 10)}</code></div>
          <div className="what"><b>{e.kind}</b> {amt(e.amountIn, e.tokenIn)} to {e.name} {e.amountOut ? <>received <b>{amt(e.amountOut, e.tokenOut)}</b></> : e.status === 'held' ? <>held as Bloxchain tx {e.bloxTxId}</> : null}
            <span className="rs">record {e.recordStatus}</span></div>
          {e.txHash && <a href={tx(e.txHash)} target="_blank" rel="noreferrer">{short(e.txHash, 6)}</a>}
        </li>
      ))}</ol>
    </section>
  )
}

export function App() {
  const [name, setName] = useState(ensDeployment.payeeName)
  const [amount, setAmount] = useState('1')
  const [rec, setRec] = useState<ResolvedPreference | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [bal, setBal] = useState<bigint | null>(null)
  const [left, setLeft] = useState<bigint | null>(null)
  const refreshBal = () => {
    client.readContract({ address: USDC.address, abi: erc20Abi, functionName: 'balanceOf', args: [payer.account as Address] }).then(setBal, () => {})
    client.readContract({ address: payer.payRouter, abi: payRouterAbi, functionName: 'remainingToday' }).then(setLeft, () => {})
  }
  useEffect(() => { refreshBal() }, [])

  async function go(e?: React.FormEvent) {
    e?.preventDefault(); setErr(''); setBusy(true); setPlan(null)
    try {
      const r = await resolvePreference(name.trim(), client); setRec(r)
      setPlan(await planPayment({ name: name.trim(), amount: amount.trim(), token: 'USDC' }, client))
    } catch (x: any) { setErr(x.shortMessage ?? x.message ?? String(x)) } finally { setBusy(false) }
  }
  useEffect(() => { go() }, [])
  const n = useMemo(() => Number(amount) || 0, [amount])

  const rail = 'ENSIP-31 payment-preference  ·  ENSIP-26 agent records  ·  Uniswap v4  ·  Bloxchain BasicAccount  ·  Sepolia 11155111'
  return (
    <div className="page-shell">
      <aside className="edge-rail edge-left" aria-hidden="true"><div className="rail-track"><span>{rail}</span></div></aside>
      <main className="content-frame">
        <header className="site-header">
          <div className="header-left"><span className="wordmark">payable</span><span className="tagline">Get paid the way your ENS name says.</span></div>
          <div className="header-right">
            <a className="demo-link" href="/demo.mp4" target="_blank" rel="noreferrer">2 min demo</a>
            <span className="net-badge"><i className="dot" />Sepolia</span>
          </div>
        </header>

        <div className="app-heading">
          <h1>Pay a name. It receives the asset it asked for.</h1>
        </div>
        <p className="lede">An agent says <q>pay {ensDeployment.payeeName} {amount || 5} USDC</q>. The name's ENSIP-31 record says which token it wants, Uniswap v4 converts on Sepolia, and the payer is a Bloxchain account that can only call <a href={addr(payer.payRouter)} target="_blank" rel="noreferrer">PayRouter</a>: up to {formatUnits(LIMITS.cap, 6)} USDC a payment and {formatUnits(LIMITS.dailyCap, 6)} a day goes out at once, anything more up to {formatUnits(LIMITS.heldMax, 6)} waits for its owner, a plain transfer <a href={tx(payer.txs.rejectDirect.hash)} target="_blank" rel="noreferrer">reverts on-chain</a>.</p>

        <div className="console-card">
          <form className="ask" onSubmit={go}>
            <label className="grow"><span className="field-label">pay</span><input value={name} onChange={e => setName(e.target.value)} spellCheck={false} aria-label="ENS name" className="ens" /></label>
            <label><span className="field-label">amount</span><input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" aria-label="amount" className="amt" /></label>
            <span className="token-chip">USDC</span>
            <button className="primary" disabled={busy}>{busy ? 'reading Sepolia' : 'quote'}</button>
            <span className="try">try <button type="button" className="chip" onClick={() => setName(ensDeployment.malformedName)}>{ensDeployment.malformedName}</button> a record that breaks ENSIP-31</span>
          </form>
          <Limits amount={n} />
          {err && <p className="err">{err}</p>}
          <dl className="facts">
            <div><dt>payer account</dt><dd><a href={addr(payer.account)} target="_blank" rel="noreferrer">{short(payer.account)}</a></dd></div>
            <div><dt>balance</dt><dd>{bal === null ? '...' : amt(bal, USDC.address)}</dd></div>
            <div><dt>agent budget today</dt><dd>{left === null ? '...' : `${amt(left, USDC.address)} of ${formatUnits(LIMITS.dailyCap, 6)} left`}</dd></div>
            <div><dt>router</dt><dd><a href={addr(payer.payRouter)} target="_blank" rel="noreferrer">{short(payer.payRouter)}</a></dd></div>
            <div><dt>agent</dt><dd><a href={addr(payer.agent)} target="_blank" rel="noreferrer">{ensDeployment.agentName}</a></dd></div>
          </dl>
        </div>

        <div className="grid">
          <section className="card"><h2>What {rec?.name ?? name} published <small>ENSv2 data record, byte by byte</small></h2>{rec ? <Record r={rec} /> : <p className="muted">resolving</p>}</section>
          <section className="card"><h2>What the agent would do <small>quote only, nothing is sent from this page</small></h2>{plan ? <Route plan={plan} /> : <p className="muted">{busy ? 'quoting on Uniswap v4' : ''}</p>}</section>
        </div>

        <Held onDone={refreshBal} />
        <Ledger />
        <footer>Sepolia 11155111 · ENSIP-31 payment-preference · ENSIP-26 agent records · Uniswap v4 PoolManager <a href={addr(SEPOLIA.poolManager)} target="_blank" rel="noreferrer">{short(SEPOLIA.poolManager)}</a> · Bloxchain BasicAccount</footer>
      </main>
      <aside className="edge-rail edge-right" aria-hidden="true"><div className="rail-track"><span>{rail}</span></div></aside>
    </div>
  )
}
