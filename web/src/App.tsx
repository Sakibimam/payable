import { useEffect, useRef, useState } from 'react'
import { SEPOLIA } from '../../lib/config'
import { addrUrl, amt, caps, chainCheck, ens, ledger, ledgerBlock, payer, short, txUrl, useConsole, type Console } from './data'
import { LimitsFrag, RecordFrag, RouteFrag, SettleFrag, Slip } from './Fragments'
import { Queue } from './Queue'
import { Fleet, Preference } from './Agents'
import quebec from './pictures/quebec-1751.jpg'
import melbourne from './pictures/melbourne-1853.jpg'
import shanghai from './pictures/shanghai-1870.jpg'

const REPO = 'https://github.com/Sakibimam/payable'

const STAGES = [
  { name: 'Read the record', clause: 'First, read the record.', why: 'The payee publishes the tokens it prefers as an ENSIP-31 record on its own name. One malformed entry and clients ignore the whole record.' },
  { name: 'Quote the route', clause: 'Then quote the route.', why: 'The amount is fixed in the sent asset, USDC. The agent asks Uniswap v4 and the Trading API for the same pair and sets a floor one percent under the live quote.' },
  { name: 'Check the limits', clause: 'Then check the limits.', why: `PayRouter pays up to ${caps.cap} USDC at once, ${caps.daily} a day. Bloxchain holds anything up to ${caps.max} for its owner.` },
  { name: 'Settle or hold', clause: 'Last, settle or hold.', why: 'A settled payment lands with its transaction hash. A held one waits in the time lock. Each ledger entry commits to the one before it.' },
]

/** Adds .in once a block scrolls into view; a block already in view on load enters at once. */
function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!('IntersectionObserver' in window)) { el.classList.add('in'); return }
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: 0.12 })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return ref
}
function Rise({ children, className = '', delay = 0, as: Tag = 'div' }: { children: React.ReactNode; className?: string; delay?: number; as?: any }) {
  const ref = useReveal<HTMLElement>()
  return <Tag ref={ref} className={'rv ' + className} style={{ '--d': delay + 'ms' } as React.CSSProperties}>{children}</Tag>
}

function Nav() {
  return (
    <header className="nav">
      <a className="mark" href="#top">payable</a>
      <nav aria-label="Sections">
        <a href="#how">How it works</a><a href="#proof">Evidence</a><a href="#agents">Agents</a><a href="#preference">Preference</a><a href="#held">Held</a><a href="#ledger">Ledger</a><a href="/demo.mp4" target="_blank" rel="noreferrer">Demo</a>
      </nav>
    </header>
  )
}

function Hero({ c }: { c: Console }) {
  return (
    <section className="hero" id="top">
      <div className="hero-copy">
        <h1><span>Pay a name.</span> <span>It gets its token.</span></h1>
        <p className="lede">An agent sends USDC. The name's own ENS record decides what lands, and a governed account decides what may leave.</p>
        <a className="btn" href="/demo.mp4" target="_blank" rel="noreferrer">Watch the demo</a>
      </div>
      <div className="stage">
        <Slip c={c} />
      </div>
    </section>
  )
}

function How({ c }: { c: Console }) {
  const [i, setI] = useState(0)
  const pct = (i / (STAGES.length - 1)) * 100
  return (
    <section className="how" id="how" aria-labelledby="how-h">
      <div className="how-left">
        <h2 id="how-h" key={'h' + i} className="swap">{STAGES[i].clause}</h2>
        <p key={'p' + i} className="swap">{STAGES[i].why}</p>
      </div>
      <div className="how-right">
        <div key={'f' + i} className="swap">
          {i === 0 && <RecordFrag c={c} />}
          {i === 1 && <RouteFrag c={c} />}
          {i === 2 && <LimitsFrag c={c} />}
          {i === 3 && <SettleFrag />}
        </div>
      </div>
      <div className="how-track">
        <div className="track"><div className="fill" style={{ width: pct + '%' }} /><div className="thumb" style={{ left: pct + '%' }} /></div>
        <input type="range" min={0} max={STAGES.length - 1} step={1} value={i} onChange={e => setI(Number(e.target.value))} aria-label="Stage of a payment" aria-valuetext={STAGES[i].name} />
        <ul className="stops">{STAGES.map((s, k) => <li key={s.name}><button type="button" className={k === i ? 'on' : ''} aria-pressed={k === i} onClick={() => setI(k)}>{s.name}</button></li>)}</ul>
      </div>
    </section>
  )
}

function Proof({ c }: { c: Console }) {
  const tiles: { name: string; fact: string; addr?: string; href: string }[] = [
    { name: 'ENS', fact: `Resolver serving ${c.rec?.name ?? ens.payeeName}`, addr: c.rec?.resolver ?? ens.payeeResolver, href: addrUrl(c.rec?.resolver ?? ens.payeeResolver) },
    { name: 'Uniswap v4', fact: 'PoolManager', addr: SEPOLIA.poolManager, href: addrUrl(SEPOLIA.poolManager) },
    { name: 'Bloxchain', fact: `Account with a ${payer.timeLockPeriodSec / 3600} hour time lock`, addr: payer.account, href: addrUrl(payer.account) },
    { name: 'PayRouter', fact: `${caps.cap} per payment, ${caps.daily} a day`, addr: payer.payRouter, href: addrUrl(payer.payRouter) },
    { name: 'Agent', fact: `${ens.agentName} publishes ENSIP-26 records`, addr: payer.agent, href: addrUrl(payer.agent) },
    { name: 'Ledger', fact: chainCheck.ok ? `${ledger.length} entries verify in this browser, through block ${ledgerBlock}` : `Chain breaks at entry ${chainCheck.seq}`, href: '#ledger' },
  ]
  return (
    <section className="proof" id="proof" aria-labelledby="proof-h">
      <div className="tiles">
        <Rise className="tile lead"><h2 id="proof-h">Open every address.</h2></Rise>
        <Tile t={tiles[0]} d={60} /><Tile t={tiles[1]} d={120} />
        <Tile t={tiles[2]} d={60} /><Tile t={tiles[3]} d={120} /><Tile t={tiles[4]} d={180} /><Tile t={tiles[5]} d={240} />
        <Rise as="figure" className="tile pic" delay={60}>
          <img src={quebec} width={1600} height={1238} alt="A bill of exchange issued at Quebec in 1751, a handwritten order to pay a named person a sum" loading="lazy" />
          <figcaption>Bill of exchange, Quebec, 1751. An order to pay a named payee.</figcaption>
        </Rise>
        <Rise as="figure" className="tile pic" delay={120}>
          <img src={shanghai} width={1558} height={632} alt="A bill of exchange from Shanghai, 1870, stamped PAID with two bill stamps" loading="lazy" />
          <figcaption>Bill of exchange, Shanghai, 1870, stamped paid.</figcaption>
        </Rise>
      </div>
    </section>
  )
}

function Tile({ t, d }: { t: { name: string; fact: string; addr?: string; href: string }; d: number }) {
  return (
    <Rise className="tile" delay={d}>
      <a href={t.href} {...(t.href.startsWith('#') ? {} : { target: '_blank', rel: 'noreferrer' })}><span className="tn">{t.name}</span><span className="tf">{t.fact}{t.addr && <code>{t.addr}</code>}</span></a>
    </Rise>
  )
}

function Held({ c }: { c: Console }) {
  return (
    <section className="held" id="held" aria-labelledby="held-h">
      <Rise className="held-copy">
        <h2 id="held-h">Above {caps.cap} USDC, the owner decides.</h2>
        <p>A payment over the cap waits in the Bloxchain time lock. The owner approves or cancels it with an EIP-712 signature, and the relay submits it. A plain transfer from the account <a href={txUrl(payer.txs.rejectDirect.hash)} target="_blank" rel="noreferrer">reverts on-chain</a>.</p>
      </Rise>
      <Rise className="held-frag" delay={120}><Queue onDone={c.refreshBal} /></Rise>
    </section>
  )
}

const KIND: Record<string, string> = { pay: 'Paid', 'held-request': 'Held', 'held-approve': 'Released', 'held-cancel': 'Cancelled' }
function Ledger() {
  const rows = [...ledger].reverse()
  const days = [...new Set(rows.map(e => e.ts.slice(0, 10)))]
  return (
    <section className="ledger" id="ledger" aria-labelledby="ledger-h">
      <Rise className="ledger-head">
        <h2 id="ledger-h">Every payment, chained.</h2>
        <p className={'chain ' + (chainCheck.ok ? 'ok' : 'bad')}>{chainCheck.ok ? `Each entry commits to the one before it. ${ledger.length} entries verify in this browser, through block ${ledgerBlock}.` : `The hash chain breaks at entry ${chainCheck.seq}.`}</p>
      </Rise>
      <Rise as="figure" className="ledger-pic" delay={80}>
        <img src={melbourne} width={1600} height={777} alt="A second of exchange from Melbourne, 1853, an order to pay a named person nine hundred and nine dollars" loading="lazy" />
        <figcaption>Second of exchange, Adams and Co, Melbourne, 1853. Pay to the order of a named payee.</figcaption>
      </Rise>
      <Rise className="ledger-list" delay={120}>
        {days.map(day => (
          <div className="group" key={day}>
            <h3>{new Date(day + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}</h3>
            <ul>{rows.filter(e => e.ts.startsWith(day)).map(e => (
              <li key={e.seq} className={'k-' + e.kind}>
                <a href={e.txHash ? txUrl(e.txHash) : '#ledger'} {...(e.txHash ? { target: '_blank', rel: 'noreferrer' } : {})}>
                  <span className="l"><i className="dot" aria-hidden="true" /><span className="t">{KIND[e.kind] ?? e.kind} {amt(e.amountIn, e.tokenIn)} to {e.name}</span>{e.recordStatus !== 'valid' && <small>record {e.recordStatus}, ignored</small>}</span>
                  <span className="r">{e.amountOut ? amt(e.amountOut, e.tokenOut) : e.status === 'held' ? `tx ${e.bloxTxId}` : ''}</span>
                </a>
              </li>
            ))}</ul>
          </div>
        ))}
      </Rise>
    </section>
  )
}

function Close() {
  return (
    <section className="close" aria-labelledby="close-h">
      <Rise>
        <p id="close-h" className="say">Quote a payment above, or open the repository and run the checks yourself.</p>
        <p className="acts"><a className="btn" href={REPO} target="_blank" rel="noreferrer">Open the repository</a><a className="link" href="/demo.mp4" target="_blank" rel="noreferrer">Watch the demo</a></p>
      </Rise>
    </section>
  )
}

function Foot() {
  return (
    <footer className="foot">
      <span>payable on Sepolia {SEPOLIA.chainId}</span>
      <span className="mid"><a href={REPO} target="_blank" rel="noreferrer">Repository</a><a href="/demo.mp4" target="_blank" rel="noreferrer">Demo</a><a href={addrUrl(payer.payRouter)} target="_blank" rel="noreferrer">PayRouter</a></span>
      <span className="end">2026</span>
      <p className="credits">Pictures: Administrative Bill of Exchange Issued at Quebec, 1751, Wilfredor, CC0, Wikimedia Commons. Bill of Exchange, Second of Exchange, Adams and Co, Melbourne, 1853, Museums Victoria, CC BY 4.0. British Foreign Bill stamps on 1870 Oriental Bank Corporation Bill of Exchange, public domain, Wikimedia Commons.</p>
    </footer>
  )
}

export function App() {
  const c = useConsole()
  return (
    <>
      <Nav />
      <main>
        <Hero c={c} />
        <How c={c} />
        <Proof c={c} />
        <Fleet c={c} />
        <Preference c={c} />
        <Held c={c} />
        <Ledger />
        <Close />
      </main>
      <Foot />
    </>
  )
}
