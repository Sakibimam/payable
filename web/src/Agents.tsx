import type { AgentLink } from '../../lib/ens/ensip25'
import { IDENTITY_REGISTRY } from '../../lib/ens/ensip25'
import { addrUrl, amt, decideEntries, deployedAgents, ens, fleet, lc, short, tokenOf, txUrl, useFleet, usePrefAgent, wethUnits, type Console, type DeployedAgent, type LiveAgent } from './data'

const dateOf = (unix: bigint | number) => new Date(Number(unix) * 1000).toISOString().slice(0, 10)
const tokenSym = (a: string) => tokenOf(a).symbol

/** Both directions of the ENSIP-25 link, as the payer checks them before any money moves. */
export function LinkCheck({ link }: { link: AgentLink }) {
  const id = link.agentId
  const name = { ok: link.nameAttestsEntry, text: link.nameAttestsEntry ? link.name + ' publishes the agent-registration record for entry ' + id : id === null ? (link.reason ?? 'no registry entry linked') : link.name + ' publishes no attestation for entry ' + id }
  const reg = { ok: link.registryClaimsName, text: link.registryClaimsName ? 'Registry entry ' + id + ' claims ' + link.name : id === null ? 'No registry entry to check' : link.nameAttestsEntry ? (link.reason ?? 'entry ' + id + ' does not claim ' + link.name) : 'Entry ' + id + ' does not claim ' + link.name }
  return (
    <ul className="linkchk" aria-label="ENSIP-25 link, checked both ways">
      <li className={name.ok ? 'ok' : 'no'}><b>Name to registry</b><span>{name.text}</span></li>
      <li className={reg.ok ? 'ok' : 'no'}><b>Registry to name</b><span>{reg.text}</span></li>
    </ul>
  )
}

const PAY = (c: Console, name: string) => () => { c.setName(name); c.setAmount('1') }
const ext = { target: '_blank', rel: 'noreferrer' } as const
const Tx = ({ h, n = 8 }: { h: string; n?: number }) => <a href={txUrl(h)} {...ext}><code>{short(h, n)}</code></a>

function AgentRow({ a, live, c }: { a: DeployedAgent & { label: string }; live?: LiveAgent; c: Console }) {
  const pruned = live ? live.status === 0 : !!a.txs.prune
  const tone = pruned ? 'pruned' : !live ? 'reading' : live.link.verified ? 'linked' : 'refused'
  const verdict = { pruned: 'Pruned', reading: 'Reading Sepolia', linked: 'Linked both ways', refused: 'Refused' }[tone]
  const rec = live?.records ?? {}
  const web = rec['agent-endpoint[web]'], mcp = rec['agent-endpoint[mcp]'], ctx = rec['agent-context']
  const consent = live?.accounts.find(x => lc(x.account) === lc(a.account))
  const owner = live?.link.owner
  return (
    <article className={'agent ' + tone} aria-labelledby={'ag-' + a.label} aria-busy={!live}>
      <header>
        <h3 id={'ag-' + a.label}>{a.name}</h3>
        <span className={'tag t-' + tone}>{verdict}</span>
        {!pruned && <a className="mini agent-try" href="#top" onClick={PAY(c, a.name)}>Quote 1 USDC to {a.label}</a>}
      </header>
      <div className="agent-body">
        {pruned ? (
          <>
            <p className="agent-note">The manager unregistered this label and emptied its records. The parent's resolver answers with nothing, and the label is available again.</p>
            <dl>
              <div><dt>Pruned</dt><dd><Tx h={a.txs.prune.hash} /></dd></div>
              <div><dt>Records emptied</dt><dd><Tx h={a.txs.emptyRecords.hash} /></dd></div>
              <div><dt>Registry status</dt><dd>{live ? 'available' : 'reading'}</dd></div>
            </dl>
          </>
        ) : (
          <>
            {ctx && <p className="agent-note">{ctx}</p>}
            {live && <LinkCheck link={live.link} />}
            <dl>
              <div><dt>Wallet</dt><dd><a href={addrUrl(a.account)} {...ext}><code>{short(a.account, 6)}</code></a></dd></div>
              <div><dt>Spawned</dt><dd><Tx h={a.txs.spawn.hash} /></dd></div>
              {live?.link.agentId && <div><dt>{a.agentId ? 'ERC-8004 entry' : 'Claims entry'}</dt><dd><a href={addrUrl(IDENTITY_REGISTRY.address)} {...ext}>#{live.link.agentId}</a>{owner && <> owned by <a href={addrUrl(owner)} {...ext}><code>{short(owner)}</code></a></>}</dd></div>}
              {live?.resolver && <div><dt>Resolver</dt><dd><a href={addrUrl(live.resolver)} {...ext}><code>{short(live.resolver, 6)}</code></a></dd></div>}
              {web && <div><dt>agent-endpoint[web]</dt><dd><a href={web} {...ext}>{web.replace('https://', '')}</a></dd></div>}
              {mcp && <div><dt>agent-endpoint[mcp]</dt><dd><a href={mcp} {...ext}>{mcp.replace('https://', '')}</a></dd></div>}
              {live && live.accounts.length > 0 && <div><dt>ENSIP-28 account</dt><dd>{consent?.ok ? 'signed consent verifies, expires ' + dateOf(consent.expiresAt ?? 0n) : consent ? 'consent rejected: ' + consent.reason : 'lists ' + short(live.accounts[0].account)}</dd></div>}
            </dl>
          </>
        )}
      </div>
    </article>
  )
}

export function Fleet({ c }: { c: Console }) {
  const { live, block, err } = useFleet()
  return (
    <section className="fleet" id="agents" aria-labelledby="fleet-h">
      <div className="sec-head">
        <h2 id="fleet-h">One name, a fleet of payees.</h2>
        <p>
          <a href={txUrl(fleet.txs.registerParent.hash)} {...ext}>{fleet.parent}</a> owns its own <a href={addrUrl(fleet.subregistry)} {...ext}>registry</a> on ENSv2. Each agent is a subname with ENSIP-26 records, and the payer sends only to a name whose ERC-8004 entry claims it back.
          {block !== undefined ? <> Read at Sepolia block {String(block)}.</> : !err && <> Reading Sepolia.</>}
        </p>
      </div>
      {err && <p className="frag-note bad" role="alert">{err}</p>}
      <div className="agents">{deployedAgents.map(a => <AgentRow key={a.label} a={a} live={live?.[a.label]} c={c} />)}</div>
    </section>
  )
}

export function Preference({ c }: { c: Console }) {
  const { state, err } = usePrefAgent()
  const next = c.plan && lc(c.plan.name) === lc(ens.payeeName) ? c.plan : null
  const want = state && state.target !== null ? decideEntries(state.balance, state.target).map(e => tokenSym(e.token)) : null
  const have = state && state.rec.preference.status === 'valid' ? state.rec.preference.entries.map(e => tokenSym(e.token ?? '')) : []
  const inStep = !!want && want.join() === have.join()
  const met = !!state && state.target !== null && state.balance >= state.target
  const tx = ens.txs, upd = Object.entries(ens.preferenceAgent)
  const reading = !state && !err
  return (
    <section className="pref" id="preference" aria-labelledby="pref-h">
      <div className="pref-copy">
        <h2 id="pref-h">The record rewrites itself.</h2>
        <p>{ens.payeeName} publishes a goal as a text record. Its own agent holds a grant on the payment-preference record alone, reads the payee's WETH balance, and puts USDC first once the goal is met. The next payment follows the new order.</p>
        <a className="btn on-stage" href="#top" onClick={PAY(c, ens.payeeName)}>Pay {ens.payeeName} from the slip</a>
      </div>
      <div className="frag pref-frag" data-ui aria-busy={reading}>
        {err && <p className="frag-note bad" role="alert">{err}</p>}
        <div className="kv"><span>payment-target</span><b>{state ? (state.target === null ? 'unset or malformed, so the agent leaves the record alone' : wethUnits(state.target) + ' WETH') : 'reading ' + ens.payeeName}</b></div>
        <div className="kv"><span>{ens.payeeName} holds</span><b>{state ? wethUnits(state.balance) + ' WETH' : 'reading'}</b></div>
        <div className={'frag-verdict ' + (!want ? '' : met ? 'fv-valid' : 'fv-open')}>{!state ? 'Reading the goal and the balance from Sepolia' : !want ? 'No goal to follow' : met ? 'Goal met: ask for USDC first' : 'Goal not met: ask for WETH first'}</div>
        <div className="kv"><span>payment-preference</span>
          {state ? <span className="prefs">{have.length ? have.map((s, i) => <b key={i} className={inStep ? 'chosen' : ''}>{i + 1}. {s}</b>) : <b>{state.rec.preference.status}</b>}</span> : <span>reading</span>}
        </div>
        {want && <p className="frag-note">{inStep ? 'The record matches what the goal asks for.' : 'The record differs from what the goal asks for. The agent rewrites it on its next pass.'}</p>}
        {next && <div className="kv"><span>Next payment</span><b>{amt(next.amountIn, next.tokenIn)} arrives as {next.mode === 'refused' ? 'nothing' : amt(next.quoteOut, next.tokenOut)}</b></div>}
        <div className="kv"><span>Agent</span><a href={addrUrl(ens.payeeAgent)} {...ext}><code>{short(ens.payeeAgent, 6)}</code></a></div>
        <div className="kv"><span>Grant</span><span>payment-preference only <Tx h={tx.grantAgent.hash} n={6} /></span></div>
        <div className="kv"><span>Other records</span><span>write denied on-chain <Tx h={tx.agentDenied.hash} n={6} /></span></div>
        <div className="kv"><span>Rewrites</span><span className="hashes">{upd.map(([k, v]) => <Tx key={k} h={v.hash} n={6} />)}</span></div>
        {state && <p className="frag-note">Read at Sepolia block {String(state.block)}.</p>}
      </div>
    </section>
  )
}
