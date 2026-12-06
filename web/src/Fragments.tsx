import type { ResolvedPreference } from '../../lib/ens/index'
import type { Plan } from '../../lib/agent/index'
import { LinkCheck } from './Agents'
import { amt, addrUrl, txUrl, fields, short, caps, payer, ens, ledger, USDC, tokenOf, type Console, type Zone } from './data'

const ZONE_TEXT: Record<Zone, string> = {
  instant: 'Goes out now from the governed account.',
  held: 'An owner-gated hold: it executes when the owner signs.',
  refused: `Above ${caps.max} USDC. The router refuses it and nothing moves.`,
}
const ZONE_WORD: Record<Zone, string> = { instant: 'Instant', held: 'Held', refused: 'Refused' }
const RANGE_MAX = 60
const PICKS = [
  { name: ens.payeeName, note: 'linked, valid record' },
  { name: ens.malformedName, note: 'record breaks ENSIP-31' },
  { name: 'iris.payable-agents.eth', note: 'fleet agent, linked' },
  { name: 'ghost.payable-agents.eth', note: 'no registry claim' },
]
const symOut = (p: Plan) => tokenOf(p.tokenOut).symbol

function prefs(rec: ResolvedPreference | null) {
  if (!rec || rec.preference.status !== 'valid') return []
  return rec.preference.entries.map((e, i) => ({ rank: i + 1, token: fields(e.raw).at(-1)!.note }))
}

/** The hero fragment: an agent sends USDC, the payee's ENSIP-31 record decides what arrives. Drag the amount across the limits. */
export function Slip({ c }: { c: Console }) {
  const { name, setName, amount, setAmount, amountOk, rec, plan, api, err, busy, bal, left, zone } = c
  const list = prefs(rec)
  const malformed = rec?.preference.status === 'malformed'
  const knob = Math.min(Math.max(Number(amount) || 0, 0), RANGE_MAX)
  const ready = !!plan && !busy
  const mode: Zone | null = ready ? plan!.mode : zone
  const sentence = !mode ? '' : mode === 'refused' && Number(amount) <= caps.max && plan?.reason ? `${plan.reason.charAt(0).toUpperCase()}${plan.reason.slice(1)}. Nothing moves.`
    : mode === 'held' && Number(amount) <= caps.cap ? `Over today's ${caps.daily} USDC instant budget. An owner-gated hold: the owner signs to release it.` : ZONE_TEXT[mode]
  const arrives = plan && plan.mode !== 'refused' ? amt(plan.quoteOut, plan.tokenOut) : null
  const swap = plan && plan.tokenOut.toLowerCase() !== plan.tokenIn.toLowerCase()
  return (
    <div className="slip" data-ui aria-busy={busy}>
      <div className="slip-row">
        <label className="slip-field">
          <span>Agent sends</span>
          <span className="slip-amount"><input value={amount} onChange={e => setAmount(e.target.value)} inputMode="decimal" aria-label="amount in USDC" aria-invalid={!amountOk} /><b>USDC</b></span>
        </label>
        <label className="slip-field slip-name">
          <span>To</span>
          <input value={name} onChange={e => setName(e.target.value)} spellCheck={false} aria-label="ENS name" autoCapitalize="off" />
        </label>
      </div>

      <div className="zones">
        <div className="zone z-instant" style={{ width: (caps.cap / RANGE_MAX) * 100 + '%' }} />
        <div className="zone z-held" style={{ left: (caps.cap / RANGE_MAX) * 100 + '%', width: ((caps.max - caps.cap) / RANGE_MAX) * 100 + '%' }} />
        <div className="zone z-refused" style={{ left: (caps.max / RANGE_MAX) * 100 + '%', right: 0 }} />
        <input type="range" min={0} max={RANGE_MAX} step={0.5} value={knob} onChange={e => setAmount(String(Number(e.target.value) || 1))} aria-label="amount against the limits" />
      </div>
      <div className="zone-keys"><span>instant to {caps.cap}</span><span>owner approves to {caps.max}</span><span>refused</span></div>

      <div className="slip-record">
        <span className="k">{name.trim() || 'The payee'} publishes</span>
        {!rec ? <span className="v soft">reading the record on Sepolia</span>
          : !rec.address ? <span className="v bad">no address record, so there is nowhere to pay</span>
          : malformed ? <span className="v bad">a malformed record, ignored whole: USDC goes to its addr</span>
          : list.length ? <span className="v prefs">{list.map(p => <b key={p.rank} className={plan && p.token === symOut(plan) && plan.mode !== 'refused' ? 'chosen' : ''}>{p.rank}. {p.token}</b>)}</span>
          : <span className="v soft">no preference: USDC goes to its addr</span>}
      </div>

      <div className="slip-link">
        <span className="k">ERC-8004 link, checked both ways</span>
        {plan ? <LinkCheck link={plan.agentLink} /> : <span className="v soft">reading the registry on Sepolia</span>}
      </div>

      <div className={'slip-out o-' + (mode ?? 'none')} aria-live="polite">
        <span className="k">{plan?.name ?? (name.trim() || 'The payee')} receives</span>
        {err ? <span className="v bad">{err}</span>
          : !amountOk ? <span className="v soft">enter an amount above 0, up to 6 decimals</span>
          : busy || !plan ? <span className="v soft">quoting on Uniswap v4</span>
          : arrives ? <span className="big">{arrives}</span>
          : <span className="big">Nothing moves</span>}
        {mode && amountOk && !busy && !err && <span className="verdict"><i>{ZONE_WORD[mode]}</i>{sentence}</span>}
        {swap && plan && plan.mode !== 'refused' && !busy && (
          <span className="via">Uniswap v4 pool, fee {plan.pool.fee / 10_000}%, floor {amt(plan.minAmountOut, plan.tokenOut)}{api && 'routing' in api ? `. Trading API ${api.routing}: ${amt(BigInt(api.amountOut), plan.tokenOut)}` : ''}</span>
        )}
      </div>

      <dl className="slip-foot">
        <div><dt>Payer</dt><dd><a href={addrUrl(payer.account)} target="_blank" rel="noreferrer">{short(payer.account)}</a> holds {bal === null ? '...' : amt(bal, USDC.address)}</dd></div>
        <div><dt>Today</dt><dd>{left === null ? '...' : `${amt(left, USDC.address)} of ${caps.daily} left`}</dd></div>
        <div><dt>Read at</dt><dd>{plan ? `Sepolia block ${plan.block}` : '...'}</dd></div>
      </dl>
      <div className="picks" role="group" aria-label="Pay another name">
        <span className="k">Try a payee</span>
        {PICKS.map(p => <button key={p.name} type="button" className={name.trim() === p.name ? 'on' : ''} aria-pressed={name.trim() === p.name} onClick={() => setName(p.name)}>{p.name}<small>{p.note}</small></button>)}
      </div>
    </div>
  )
}

/** Stage 1: the record as it sits on-chain, ERC-7930 field by field. */
export function RecordFrag({ c }: { c: Console }) {
  const { rec, name } = c
  if (!rec) return <div className="frag" data-ui><p className="frag-note">Reading {name.trim()} on Sepolia</p></div>
  const p = rec.preference
  return (
    <div className="frag" data-ui>
      <div className="kv"><span>addr</span>{rec.address ? <a href={addrUrl(rec.address)} target="_blank" rel="noreferrer"><code>{short(rec.address, 6)}</code></a> : <span>none</span>}</div>
      <div className="kv"><span>resolver</span>{rec.resolver ? <a href={addrUrl(rec.resolver)} target="_blank" rel="noreferrer"><code>{short(rec.resolver, 6)}</code></a> : <span>none</span>}</div>
      <div className={'frag-verdict fv-' + p.status}>payment-preference: {p.status}{p.status === 'malformed' ? '. Clients ignore the whole record.' : ''}</div>
      {p.status === 'valid' ? p.entries.map((e, i) => (
        <div className="entry" key={i}>
          <div className="rank">{i + 1}</div>
          <div className="bytes">{fields(e.raw).map(f => (
            <div className="field" key={f.k}><code>{f.v || '..'}</code><small>{f.k}</small>{f.note && <b>{f.note}</b>}</div>
          ))}</div>
        </div>
      )) : rec.raw && <code className="rawline">{rec.raw}</code>}
    </div>
  )
}

/** Two live quotes for the same swap: the on-chain V4Quoter the router floors against, and the Uniswap Trading API. */
function QuotePair({ plan, api }: { plan: Plan; api: Console['api'] }) {
  const ok = api && 'routing' in api ? api : null
  const gap = ok ? Number(((BigInt(ok.amountOut) - plan.quoteOut) * 100_000n) / plan.quoteOut) / 1000 : null
  return (
    <div className="pair" role="group" aria-label="Two quotes for the same swap">
      <div className="side">
        <h4>V4Quoter</h4>
        <b className="out">{amt(plan.quoteOut, plan.tokenOut)}</b>
        <dl>
          <div><dt>Route</dt><dd>pool fee {plan.pool.fee / 10_000}%</dd></div>
          <div><dt>Read</dt><dd>Sepolia block {plan.block}</dd></div>
          <div><dt>Floor</dt><dd>{amt(plan.minAmountOut, plan.tokenOut)}</dd></div>
        </dl>
      </div>
      <div className="side">
        <h4>Trading API</h4>
        {ok ? <>
          <b className="out">{amt(BigInt(ok.amountOut), plan.tokenOut)}</b>
          <dl>
            <div><dt>Routing</dt><dd>{ok.routing}</dd></div>
            <div><dt>Hops</dt><dd>{ok.hops.join(', ')}</dd></div>
            <div><dt>Request</dt><dd><code>{ok.requestId}</code></dd></div>
            <div><dt>Quoted</dt><dd>{ok.quotedAt.slice(11, 19)} UTC, {ok.latencyMs} ms</dd></div>
            <div><dt>Origin</dt><dd>{ok.origin}</dd></div>
          </dl>
        </> : api ? <p className="frag-note bad">{'error' in api ? api.error.slice(0, 120) : ''}</p>
          : <p className="frag-note">Asking the Trading API</p>}
      </div>
      {gap !== null && <p className="gap">Trading API output is {gap >= 0 ? '+' : ''}{gap.toFixed(2)}% against the V4Quoter.</p>}
    </div>
  )
}

/** Stage 2: the route the agent would take. */
export function RouteFrag({ c }: { c: Console }) {
  const { plan, api, busy, err } = c
  if (err) return <div className="frag" data-ui><p className="frag-note bad">{err}</p></div>
  if (!plan || busy) return <div className="frag" data-ui><p className="frag-note">Quoting on Uniswap v4</p></div>
  const swap = plan.tokenOut.toLowerCase() !== plan.tokenIn.toLowerCase()
  return (
    <div className="frag" data-ui>
      <ol className="route">
        <li><b>{amt(plan.amountIn, plan.tokenIn)}</b><span>from governed account {short(payer.account)}</span></li>
        <li>{swap ? <><b>Uniswap v4 pool, fee {plan.pool.fee / 10_000}%</b><span>live quote {amt(plan.quoteOut, plan.tokenOut)}, floor {amt(plan.minAmountOut, plan.tokenOut)}</span></> : <><b>No swap</b><span>the record asks for the asset sent</span></>}</li>
        <li><b>{plan.mode === 'refused' ? 'Nothing' : amt(plan.quoteOut, plan.tokenOut)}</b><span>to {plan.name} at {short(plan.recipient)}</span></li>
      </ol>
      {swap && <QuotePair plan={plan} api={api} />}
      <p className="frag-note">Read at Sepolia block {plan.block}. Quote only, nothing is sent from this page.</p>
    </div>
  )
}

/** Stage 3: the limits the chain enforces, and the direct transfer that reverts. */
export function LimitsFrag({ c }: { c: Console }) {
  const { left } = c
  return (
    <div className="frag" data-ui>
      <div className="lanes">
        <div className="lane l-instant"><b>Up to {caps.cap} USDC</b><span>PayRouter pays at once, {caps.daily} USDC a day</span></div>
        <div className="lane l-held"><b>Up to {caps.max} USDC</b><span>owner-gated hold: executes when the owner signs</span></div>
        <div className="lane l-refused"><b>Above {caps.max} USDC</b><span>refused by the router</span></div>
      </div>
      <div className="kv"><span>budget left today</span><span>{left === null ? '...' : `${amt(left, USDC.address)} of ${caps.daily}`}</span></div>
      <div className="kv"><span>router</span><a href={addrUrl(payer.payRouter)} target="_blank" rel="noreferrer"><code>{short(payer.payRouter, 6)}</code></a></div>
      <div className="revert">
        <b>Direct transfer: reverted</b>
        <span>The agent tried a plain USDC transfer from the account. Only PayRouter is whitelisted, so it fails with TargetNotWhitelisted.</span>
        <a href={txUrl(payer.txs.rejectDirect.hash)} target="_blank" rel="noreferrer"><code>{short(payer.txs.rejectDirect.hash, 8)}</code></a>
      </div>
    </div>
  )
}

/** Stage 4: what settled and what was held, the two newest entries from the hash-chained ledger. */
export function SettleFrag() {
  const settled = [...ledger].reverse().find(e => e.status === 'settled' && e.amountOut)
  const held = [...ledger].reverse().find(e => e.kind === 'held-request')
  const rows = [settled, held].filter(Boolean) as typeof ledger
  return (
    <div className="frag" data-ui>
      {rows.map(e => (
        <div className="settle" key={e.seq}>
          <b>{e.status === 'settled' ? 'Settled' : 'Held'} <em>{amt(e.amountIn, e.tokenIn)}</em> to {e.name}</b>
          <span>{e.amountOut ? `received ${amt(e.amountOut, e.tokenOut)}` : e.bloxTxId ? `Bloxchain tx ${e.bloxTxId} waits for the owner` : ''}</span>
          <code>{e.prevHash.slice(0, 10)} to {e.hash.slice(0, 10)}</code>
          {e.txHash && <a href={txUrl(e.txHash)} target="_blank" rel="noreferrer"><code>{short(e.txHash, 8)}</code></a>}
        </div>
      ))}
    </div>
  )
}
