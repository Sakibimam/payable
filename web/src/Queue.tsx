import { useEffect, useState } from 'react'
import { createWalletClient, custom } from 'viem'
import { SEPOLIA } from '../../lib/config'
import { toJson } from '../../lib/agent/index'
import { listHeld, buildOwnerDecision, type HeldPayment } from '../../lib/blox/read'
import { client, payer, amt, addrUrl, short, tokenOf, lc, when, USDC } from './data'

/** The owner-gated hold queue. Pending rows carry approve and cancel; the owner wallet signs EIP-712 and the relay submits it. */
export function Queue({ onDone }: { onDone: () => void }) {
  const [rows, setRows] = useState<HeldPayment[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('')
  const [who, setWho] = useState('')
  const isOwner = !!who && lc(who) === lc(payer.owner)
  useEffect(() => {
    const eth = (window as any).ethereum
    if (!eth) return
    const set = (a: string[]) => setWho(a?.[0] ?? '')
    eth.request({ method: 'eth_accounts' }).then(set, () => {})
    eth.on?.('accountsChanged', set)
    return () => eth.removeListener?.('accountsChanged', set)
  }, [])
  async function connect() {
    setErr('')
    try {
      const eth = (window as any).ethereum
      if (!eth) throw new Error('Open this page in a browser with an injected wallet holding ' + short(payer.owner))
      setWho((await eth.request({ method: 'eth_requestAccounts' }))[0] ?? '')
    } catch (e: any) { setErr(e.shortMessage ?? e.message ?? String(e)) }
  }
  const load = () => listHeld(client).then(r => { setRows(r.reverse()); setErr('') }, e => setErr(String(e.message ?? e)))
  useEffect(() => { load() }, [])

  async function decide(id: bigint, action: 'approve' | 'cancel') {
    setErr(''); setBusy(id + action)
    try {
      const eth = (window as any).ethereum
      if (!eth) throw new Error('Connect the owner wallet: an injected wallet holding ' + short(payer.owner))
      const wallet = createWalletClient({ chain: SEPOLIA.chain, transport: custom(eth) })
      const [who] = await wallet.requestAddresses()
      if (lc(who) !== lc(payer.owner)) throw new Error(`Connected ${short(who)}, the account owner is ${short(payer.owner)}`)
      const typed = await buildOwnerDecision(id, action, client)
      const signature = await wallet.signTypedData({ ...(typed as any), account: who })
      const res = await fetch('/api/relay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(toJson({ typedData: typed, signature })) })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error ?? 'relay failed')
      await load(); onDone()
    } catch (e: any) { setErr(e.shortMessage ?? e.message ?? String(e)) } finally { setBusy('') }
  }

  return (
    <div className="frag queue" data-ui>
      {err && <p className="frag-note bad" role="alert">{err}</p>}
      {!rows ? <p className="frag-note">Reading the account history from Sepolia</p>
        : rows.length === 0 ? <p className="frag-note">No payment has been held yet.</p> : (
        <div className="table-wrap"><table>
          <thead><tr><th className="c-tx">Tx</th><th>Amount</th><th>State</th><th><span className="sr">Owner actions</span></th><th className="c-to">To</th><th className="c-out">Pays out</th><th className="c-rel">Time lock ends</th></tr></thead>
          <tbody>{rows.map(h => (
            <tr key={String(h.bloxTxId)} className={h.status === 'pending' ? 'pend' : ''}>
              <td className="c-tx">{String(h.bloxTxId)}</td>
              <td>{amt(h.params.amountIn, USDC.address)}</td>
              <td><span className={'tag t-' + h.status}>{h.status}</span></td>
              <td className="acts">{h.status === 'pending' && (isOwner ? <>
                <button className="mini" disabled={!!busy} onClick={() => decide(h.bloxTxId, 'approve')}>{busy === h.bloxTxId + 'approve' ? 'Signing' : 'Approve'}</button>
                <button className="mini quiet" disabled={!!busy} onClick={() => decide(h.bloxTxId, 'cancel')}>{busy === h.bloxTxId + 'cancel' ? 'Signing' : 'Cancel'}</button>
              </> : <button className="mini quiet" onClick={connect}>{who ? 'Owner only' : 'Connect owner'}</button>)}</td>
              <td className="c-to"><a href={addrUrl(h.params.recipient)} target="_blank" rel="noreferrer"><code>{short(h.params.recipient)}</code></a></td>
              <td className="c-out">{tokenOf(h.params.tokenOut).symbol}</td>
              <td className="c-rel">{when(h.releaseTime)}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {rows && rows.some(h => h.status === 'pending') && <p className="frag-note">{rows.filter(h => h.status === 'pending').map(h => `#${h.bloxTxId} time lock ends ${when(h.releaseTime)}`).join(', ')}. Only the account owner can approve or cancel, by signing EIP-712 typed data in a connected wallet. The owner's signature releases a hold at once through the meta-transaction path, which skips the time lock end; approved rows have settled.</p>}
    </div>
  )
}
