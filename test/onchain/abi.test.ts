import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { payRouterAbi } from '../../lib/abi/payRouter'

// contracts/src/PayRouter.sol must compile to exactly the frozen interface other modules code against.
const strip = (x: any): any =>
  Array.isArray(x)
    ? x.map(strip)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.entries(x)
            .filter(([k, v]) => k !== 'internalType' && !(k === 'anonymous' && v === false))
            .map(([k, v]) => [k, strip(v)]),
        )
      : x
const key = (x: any) => `${x.type}:${x.name ?? ''}`
const sorted = (abi: any[]) => strip(abi).sort((a: any, b: any) => key(a).localeCompare(key(b)))

describe('PayRouter ABI', () => {
  it('forge artifact equals lib/abi/payRouter.ts', () => {
    const artifact = JSON.parse(readFileSync(resolve(__dirname, '../../contracts/out/PayRouter.sol/PayRouter.json'), 'utf8'))
    expect(sorted(artifact.abi)).toEqual(sorted(payRouterAbi as any))
  })
})
