import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  hashTypedData,
  http,
  parseEventLogs,
  recoverAddress,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from 'viem'
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { ALL_ERROR_ABI, ENGINE_BLOX_EVENTS_ABI, buildMetaTxTypedData } from '@bloxchain/sdk'
import { SEPOLIA, type TxRef } from '../config'
import { payRouterAbi, type PayParams } from '../abi/payRouter'
import {
  EXEC,
  HANDLER,
  OPERATION,
  PAY_GAS_LIMIT,
  TX_STATUS,
  TxAction,
  accountAbi,
  buildDecisionMetaTx,
  encodePayParams,
  opType,
  type MetaTransaction,
} from './governance'

// Node-only: keys come from the repo's gitignored .env and never leave this process.

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
try {
  process.loadEnvFile(resolve(REPO_ROOT, '.env'))
} catch {
  // no .env: callers that need a key fail with a named variable below
}

// BLOX_RPC_URL points the whole module at a local anvil fork (rehearsals, tests). Unset = live Sepolia.
export const rpcUrl = () => process.env.BLOX_RPC_URL || process.env.SEPOLIA_RPC_URL || SEPOLIA.rpcUrl
export const isLive = () => !process.env.BLOX_RPC_URL

export type Signer = 'OWNER' | 'BROADCASTER' | 'AGENT'
const accounts = new Map<Signer, PrivateKeyAccount>()
export function signer(name: Signer): PrivateKeyAccount {
  let a = accounts.get(name)
  if (!a) {
    const key = process.env[name + '_PRIVATE_KEY']
    if (!key) throw new Error(`${name}_PRIVATE_KEY missing from .env`)
    a = privateKeyToAccount(key as Hex)
    accounts.set(name, a)
  }
  return a
}

let _public: PublicClient | undefined
export function publicClient(): PublicClient {
  return (_public ??= createPublicClient({ chain: SEPOLIA.chain, transport: http(rpcUrl(), { timeout: 90_000 }) }) as PublicClient)
}
export const walletClient = (name: Signer) =>
  createWalletClient({ account: signer(name), chain: SEPOLIA.chain, transport: http(rpcUrl(), { timeout: 90_000 }) })

export type Ctx = { account: Address; router: Address }
export type Sent = TxRef & { txHash: Hex; receipt: TransactionReceipt }

const ERROR_ABI = [...(ALL_ERROR_ABI as any[]), ...payRouterAbi.filter((x) => x.type === 'error')]

export function explainRevert(e: unknown): string {
  let err: any = e
  while (err) {
    const data = err.data?.data ?? err.data
    if (typeof data === 'string' && data.startsWith('0x') && data.length >= 10) {
      try {
        const d = decodeErrorResult({ abi: ERROR_ABI, data: data as Hex })
        return `${d.errorName}(${(d.args ?? []).map(String).join(', ')})`
      } catch {
        return data
      }
    }
    err = err.cause
  }
  return (e as any)?.shortMessage ?? String(e)
}

type Call = { address: Address; abi: any; functionName: string; args?: readonly unknown[]; value?: bigint; gas?: bigint }

// Simulate, send, wait for the receipt, throw on revert. extraGas is added on top of the estimate for
// calls that forward a fixed gas budget to an inner call (EngineBlox executes targets with params.gasLimit,
// and a failed inner call does not revert the outer transaction, so an exact estimate is not enough).
export async function send(from: Signer, call: Call, extraGas = 0n): Promise<Sent> {
  const pc = publicClient()
  const account = signer(from)
  let gas = call.gas
  try {
    await pc.simulateContract({ ...call, account } as any)
    if (gas === undefined) gas = (await pc.estimateContractGas({ ...call, account } as any)) + extraGas
  } catch (e) {
    throw new Error(`${call.functionName} from ${from} would revert: ${explainRevert(e)}`)
  }
  const hash = await walletClient(from).writeContract({ ...call, gas } as any)
  const receipt = await pc.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`${call.functionName} reverted on-chain: ${hash}`)
  return { hash, txHash: hash, block: Number(receipt.blockNumber), receipt }
}

export type InnerOutcome = { txId: bigint; status: (typeof TX_STATUS)[number]; functionHash: Hex; target: Address }
export function innerOutcomes(receipt: TransactionReceipt, account: Address): InnerOutcome[] {
  return parseEventLogs({ abi: ENGINE_BLOX_EVENTS_ABI as any, logs: receipt.logs, eventName: 'TransactionEvent' })
    .filter((l: any) => l.address.toLowerCase() === account.toLowerCase())
    .map((l: any) => ({ txId: l.args.txId, status: TX_STATUS[Number(l.args.status)], functionHash: l.args.functionHash, target: l.args.target }))
}

// The last lifecycle event of the governed transaction in this receipt must be `want`.
export function assertInner(receipt: TransactionReceipt, account: Address, want: (typeof TX_STATUS)[number]): InnerOutcome {
  const all = innerOutcomes(receipt, account)
  const last = all.at(-1)
  if (!last) throw new Error(`no Bloxchain TransactionEvent in ${receipt.transactionHash}`)
  if (last.status !== want) {
    throw new Error(`Bloxchain tx ${last.txId} ended ${last.status}, expected ${want} (${receipt.transactionHash})`)
  }
  return last
}

export type PaidLog = { node: Hex; recipient: Address; tokenOut: Address; amountIn: bigint; amountOut: bigint; held: boolean }
export function paidLogs(receipt: TransactionReceipt, router: Address): PaidLog[] {
  return parseEventLogs({ abi: payRouterAbi, logs: receipt.logs, eventName: 'Paid' })
    .filter((l) => l.address.toLowerCase() === router.toLowerCase())
    .map((l) => l.args as PaidLog)
}

// One-shot governed call: the signer signs a SIGN_META_REQUEST_AND_APPROVE meta-transaction,
// the broadcaster submits it, the account executes it at once if the signer's role allows it.
export async function metaRequestAndApprove(
  account: Address,
  o: {
    by: Signer
    handler: 'requestAndApproveExecution' | 'roleConfigBatchRequestAndApprove' | 'guardConfigBatchRequestAndApprove'
    target: Address
    selector: Hex
    params: Hex
    gasLimit: bigint
    operationType: Hex
  },
  expect: (typeof TX_STATUS)[number] = 'COMPLETED',
): Promise<Sent & { bloxTxId: bigint }> {
  const pc = publicClient()
  const who = signer(o.by).address
  const mp = await pc.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'createMetaTxParams',
    args: [account, HANDLER[o.handler], TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, who],
  })
  const unsigned = (await pc.readContract({
    address: account,
    abi: accountAbi,
    functionName: 'generateUnsignedMetaTransactionForNew',
    args: [who, o.target, 0n, o.gasLimit, o.operationType, o.selector, o.params, mp],
  })) as unknown as MetaTransaction
  const signature = await signer(o.by).sign({ hash: unsigned.message })
  const sent = await send('BROADCASTER', { address: account, abi: accountAbi, functionName: o.handler, args: [{ ...unsigned, signature }] }, o.gasLimit + 150_000n)
  const inner = assertInner(sent.receipt, account, expect)
  return { ...sent, bloxTxId: inner.txId }
}

// Instant payment: AGENT signs, BROADCASTER submits, PayRouter.pay runs inside the account (amountIn <= cap).
export async function payInstant(ctx: Ctx, p: PayParams): Promise<Sent & { paid: PaidLog; bloxTxId: bigint }> {
  const sent = await metaRequestAndApprove(ctx.account, {
    by: 'AGENT',
    handler: 'requestAndApproveExecution',
    target: ctx.router,
    selector: EXEC.pay,
    params: encodePayParams(p),
    gasLimit: PAY_GAS_LIMIT,
    operationType: opType(OPERATION.pay),
  })
  const [paid] = paidLogs(sent.receipt, ctx.router)
  if (!paid || paid.held || paid.recipient.toLowerCase() !== p.recipient.toLowerCase()) {
    throw new Error(`pay ${sent.txHash} emitted no matching Paid event`)
  }
  return { ...sent, paid }
}

// Held payment request: AGENT asks the account to run PayRouter.payHeld after the time lock.
export async function requestHeld(ctx: Ctx, p: PayParams): Promise<Sent & { bloxTxId: bigint }> {
  const sent = await send('AGENT', {
    address: ctx.account,
    abi: accountAbi,
    functionName: 'executeWithTimeLock',
    args: [ctx.router, 0n, EXEC.payHeld, encodePayParams(p), PAY_GAS_LIMIT, opType(OPERATION.payHeld)],
  })
  const inner = assertInner(sent.receipt, ctx.account, 'PENDING')
  return { ...sent, bloxTxId: inner.txId }
}

function typedDataFor(unsigned: MetaTransaction, account: Address) {
  return buildMetaTxTypedData(unsigned as any, account, SEPOLIA.chainId)
}

// BROADCASTER submits an OWNER-signed approve/cancel for a pending held payment.
export async function relayDecision(ctx: Ctx, typedData: any, signature: Hex): Promise<Sent & { paid?: PaidLog }> {
  const pc = publicClient()
  const owner = (await pc.readContract({ address: ctx.account, abi: accountAbi, functionName: 'owner' })) as Address
  const m = typedData.message
  const action = Number(m.params.action)
  if (action !== TxAction.SIGN_META_APPROVE && action !== TxAction.SIGN_META_CANCEL) throw new Error(`not an owner decision: action ${action}`)
  if (String(typedData.domain.verifyingContract).toLowerCase() !== ctx.account.toLowerCase()) throw new Error('typed data is for another account')
  const mp = {
    chainId: BigInt(m.params.chainId),
    nonce: BigInt(m.params.nonce),
    handlerContract: m.params.handlerContract as Address,
    handlerSelector: m.params.handlerSelector as Hex,
    action,
    deadline: BigInt(m.params.deadline),
    maxGasPrice: BigInt(m.params.maxGasPrice),
    signer: m.params.signer as Address,
  }
  const txId = BigInt(m.txRecord.txId)
  const unsigned = (await pc.readContract({
    address: ctx.account,
    abi: accountAbi,
    functionName: 'generateUnsignedMetaTransactionForExisting',
    args: [txId, mp],
    account: owner,
  })) as unknown as MetaTransaction
  if (hashTypedData(typedDataFor(unsigned, ctx.account) as any) !== unsigned.message) throw new Error('typed data digest mismatch')
  const recovered = await recoverAddress({ hash: unsigned.message, signature })
  if (recovered.toLowerCase() !== owner.toLowerCase()) throw new Error(`decision signed by ${recovered}, owner is ${owner}`)
  const approve = action === TxAction.SIGN_META_APPROVE
  const sent = await send(
    'BROADCASTER',
    {
      address: ctx.account,
      abi: accountAbi,
      functionName: approve ? 'approveTimeLockExecutionWithMetaTx' : 'cancelTimeLockExecutionWithMetaTx',
      args: [{ ...unsigned, signature }],
    },
    approve ? PAY_GAS_LIMIT + 150_000n : 0n,
  )
  assertInner(sent.receipt, ctx.account, approve ? 'COMPLETED' : 'CANCELLED')
  if (!approve) return sent
  // The router the held request named (an older router for requests made before a redeploy).
  const paid = paidLogs(sent.receipt, unsigned.txRecord.params.target as Address).find((x) => x.held)
  if (!paid) throw new Error(`approve ${sent.txHash} emitted no Paid(held=true)`)
  return { ...sent, paid }
}

// Same decision signed with the OWNER key from .env (CLI path; the web path signs in the owner's wallet).
export async function decideHeld(ctx: Ctx, txId: bigint, action: 'approve' | 'cancel') {
  const owner = signer('OWNER')
  const unsigned = await buildDecisionMetaTx(publicClient(), ctx.account, txId, action, owner.address)
  const signature = await owner.sign({ hash: unsigned.message })
  return relayDecision(ctx, typedDataFor(unsigned, ctx.account), signature)
}
