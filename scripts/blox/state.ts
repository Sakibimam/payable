import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { Hex } from 'viem'
import { DEPLOYMENT_FILES, SEPOLIA, type PayerDeployment } from '../../lib/config'
import { REPO_ROOT, isLive, type Ctx } from '../../lib/blox/ops'

// Live runs read and write deployments/payer.sepolia.json; fork rehearsals (BLOX_RPC_URL) use BLOX_STATE_FILE.
export function statePath(): string {
  if (isLive()) return resolve(REPO_ROOT, DEPLOYMENT_FILES.payer)
  const p = process.env.BLOX_STATE_FILE
  if (!p) throw new Error('fork run (BLOX_RPC_URL set) needs BLOX_STATE_FILE; deployments/ only holds live Sepolia runs')
  if (resolve(p).startsWith(resolve(REPO_ROOT, 'deployments'))) throw new Error('fork state must not be written under deployments/')
  return p
}

export const hasState = () => existsSync(statePath())

export function loadState(): PayerDeployment {
  const p = statePath()
  if (!existsSync(p)) throw new Error(`${p} missing: run pnpm blox:setup`)
  return JSON.parse(readFileSync(p, 'utf8'))
}

export function saveState(s: PayerDeployment) {
  const p = statePath()
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, JSON.stringify(s, null, 2) + '\n')
}

export const ctxOf = (s: PayerDeployment): Ctx => ({ account: s.account, router: s.payRouter })

export function recordTx(s: PayerDeployment, key: string, t: { hash?: Hex; txHash?: Hex; block: number }, tag: string) {
  s.txs[key] = { hash: (t.hash ?? t.txHash)!, block: t.block }
  saveState(s)
  const where = isLive() ? `${SEPOLIA.explorer}/tx/${s.txs[key].hash}` : `${s.txs[key].hash} (fork)`
  console.log(`[${tag}] ${key}: ${where} block ${t.block}`)
}
