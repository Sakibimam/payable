import { describe, expect, it } from 'vitest'
import { encodeAbiParameters, keccak256, stringToHex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { namehash } from 'viem/ens'
import { checkProof, consentTypedData, decodeAccounts, encodeAccounts, encodeProof, proofKey } from './ensip28'

const signer = privateKeyToAccount(generatePrivateKey())
const other = privateKeyToAccount(generatePrivateKey())
const node = namehash('agent.example.eth')
const now = 1_800_000_000n
const base = { node, recordsChainId: 11155111, accountChainId: 11155111, account: signer.address, now, hasCode: false }
const sign = (by = signer, expiresAt = now + 86_400n, over = base) => by.signTypedData(consentTypedData({ ...over, expiresAt })).then(s => encodeProof(expiresAt, s))

describe('ENSIP-28', () => {
  it('matches the spec type hash and Sepolia domain separator', () => {
    expect(keccak256(stringToHex('Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)'))).toBe('0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d')
    const { domain: d } = consentTypedData({ ...base, expiresAt: 1n })
    const k = (s: string) => keccak256(stringToHex(s))
    expect(k('EIP712Domain(string name,string version,uint256 chainId)')).toBe('0xc2f8787176b8ac6bf7215b4adcc1e069bf4ab82d9ab1df05a57a91d425935b6e')
    expect(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }], [k('EIP712Domain(string name,string version,uint256 chainId)'), k(d.name), k(d.version), BigInt(d.chainId)]))).toBe('0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6')
  })
  it('encodes accounts as 32-byte words and keys proofs by lowercase address', () => {
    const v = encodeAccounts([signer.address, other.address])
    expect(v.length).toBe(2 + 128)
    expect(decodeAccounts(v).map(a => a.toLowerCase())).toEqual([signer.address, other.address].map(a => a.toLowerCase()))
    expect(proofKey(1, '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045')).toBe('accounts[1][0xd8da6bf26964af9d7eed9e03e53415d37aa96045]')
  })
  it('accepts the account own consent', async () => {
    expect(await checkProof({ ...base, proof: await sign() })).toMatchObject({ ok: true })
  })
  it('rejects a proof signed by someone else, for another name, expired, zero, too long or missing (failing paths)', async () => {
    expect((await checkProof({ ...base, proof: await sign(other) })).ok).toBe(false)
    expect((await checkProof({ ...base, node: namehash('other.eth'), proof: await sign() })).ok).toBe(false)
    expect((await checkProof({ ...base, recordsChainId: 1, proof: await sign() })).ok).toBe(false)
    expect((await checkProof({ ...base, proof: await sign(signer, now) })).reason).toBe('expired')
    expect((await checkProof({ ...base, proof: encodeProof(0n, '0x01') })).reason).toBe('expiresAt is zero')
    expect((await checkProof({ ...base, proof: await sign(signer, now + 3n * 365n * 86_400n) })).ok).toBe(false)
    expect((await checkProof({ ...base, proof: '0x' })).ok).toBe(false)
  })
  it('a contract account is judged by ERC-1271 only, never by ecrecover', async () => {
    const proof = await sign()
    expect((await checkProof({ ...base, proof, hasCode: true, isValid1271: async () => { throw new Error('revert') } })).ok).toBe(false)
    expect((await checkProof({ ...base, proof, hasCode: true, isValid1271: async () => true })).ok).toBe(true)
  })
})
