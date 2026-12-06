// ENSIP-28 Name Owned Accounts: a name lists accounts per chain (data record accounts[<chainId>]) and each listed
// account proves consent with an EIP-712 signature stored at accounts[<chainId>][0x<account>].
import {
  concatHex, decodeAbiParameters, encodeAbiParameters, hashTypedData, isAddressEqual, padHex, recoverTypedDataAddress, sliceHex, size,
  type Address, type Hex, type PublicClient,
} from 'viem'
import { namehash, normalize } from 'viem/ens'
import { findResolver, readRecord } from './index'

export const accountsKey = (chainId: number) => `accounts[${chainId}]`
export const proofKey = (chainId: number, account: Address) => `accounts[${chainId}][${account.toLowerCase()}]`
export const ACCOUNTS_CHAINS_KEY = 'accounts-chains'
const TWO_YEARS = 2n * 365n * 24n * 3600n + 24n * 3600n // spec says "at most two years": allow a leap day

export function consentTypedData(p: { node: Hex; recordsChainId: number; accountChainId: number; account: Address; expiresAt: bigint }) {
  return {
    domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: p.recordsChainId },
    types: { Consent: [
      { name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' },
      { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' },
    ] },
    primaryType: 'Consent' as const,
    message: { node: p.node, accountChainId: BigInt(p.accountChainId), account: p.account, expiresAt: p.expiresAt },
  }
}

export const encodeAccounts = (accounts: Address[]): Hex => concatHex(accounts.map(a => padHex(a, { size: 32 })))
export const decodeAccounts = (v: Hex): Address[] =>
  size(v) % 32 ? [] : Array.from({ length: size(v) / 32 }, (_, i) => sliceHex(v, i * 32 + 12, i * 32 + 32) as Address)
export const encodeProof = (expiresAt: bigint, signature: Hex): Hex => encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature])
export const encodeChains = (ids: number[]): Hex => encodeAbiParameters(ids.map(() => ({ type: 'uint256' })), ids.map(BigInt))

/** Steps 3 and 4 of ENSIP-28 verification for one account. isValid1271 is consulted only when the account has code. */
export async function checkProof(p: {
  node: Hex; recordsChainId: number; accountChainId: number; account: Address; proof: Hex; now: bigint
  hasCode: boolean; isValid1271?: (digest: Hex, signature: Hex) => Promise<boolean>
}): Promise<{ ok: boolean; reason?: string; expiresAt?: bigint }> {
  if (!p.proof || p.proof === '0x') return { ok: false, reason: 'no proof record' }
  let expiresAt: bigint, signature: Hex
  try { [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], p.proof) } catch { return { ok: false, reason: 'proof does not decode' } }
  if (expiresAt === 0n) return { ok: false, reason: 'expiresAt is zero' }
  if (signature === '0x') return { ok: false, reason: 'empty signature' }
  if (p.now >= expiresAt) return { ok: false, reason: 'expired', expiresAt }
  if (expiresAt - p.now > TWO_YEARS) return { ok: false, reason: 'expiresAt more than two years out', expiresAt }
  const typed = consentTypedData({ ...p, expiresAt })
  if (p.hasCode) return (await p.isValid1271?.(hashTypedData(typed), signature).catch(() => false)) ? { ok: true, expiresAt } : { ok: false, reason: 'ERC-1271 rejected', expiresAt }
  let signer: Address
  try { signer = await recoverTypedDataAddress({ ...typed, signature }) } catch { return { ok: false, reason: 'bad signature', expiresAt } }
  return isAddressEqual(signer, p.account) ? { ok: true, expiresAt } : { ok: false, reason: 'signed by ' + signer, expiresAt }
}

const erc1271Abi = [{ type: 'function', name: 'isValidSignature', stateMutability: 'view', inputs: [{ type: 'bytes32' }, { type: 'bytes' }], outputs: [{ type: 'bytes4' }] }] as const

/** Reads a name's accounts on accountChainId from the live resolver and verifies every proof (records and accounts on the client's chain). */
export async function resolveOwnedAccounts(name: string, accountChainId: number, client: PublicClient) {
  const norm = normalize(name)
  const resolver = await findResolver(norm, client)
  if (!resolver) return []
  const node = namehash(norm)
  const recordsChainId = await client.getChainId()
  const now = (await client.getBlock()).timestamp
  const listed = decodeAccounts(await readRecord(client, resolver, norm, 'data', [node, accountsKey(accountChainId)]))
  return Promise.all(listed.map(async account => {
    const proof = await readRecord(client, resolver, norm, 'data', [node, proofKey(accountChainId, account)]) as Hex
    const code = await client.getCode({ address: account })
    const r = await checkProof({ node, recordsChainId, accountChainId, account, proof, now, hasCode: !!code && code !== '0x',
      isValid1271: async (digest, sig) => (await client.readContract({ address: account, abi: erc1271Abi, functionName: 'isValidSignature', args: [digest, sig] })) === '0x1626ba7e' })
    return { account, ...r }
  }))
}
