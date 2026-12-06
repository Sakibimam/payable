// pnpm blox:reject
// AGENT asks the governed account to call USDC.transfer(agent, 1 USDC) directly, bypassing PayRouter.
// transfer(address,uint256) has an empty target whitelist, so EngineBlox reverts TargetNotWhitelisted.
// The transaction is sent with an explicit gas limit so it is MINED and fails on-chain (status 0),
// then replayed at its block to show the revert reason.
import { encodeAbiParameters, encodeFunctionData, erc20Abi, parseUnits } from 'viem'
import { SEPOLIA } from '../../lib/config'
import { EXEC, accountAbi } from '../../lib/blox/governance'
import { explainRevert, isLive, publicClient, signer, walletClient } from '../../lib/blox/ops'
import { loadState, recordTx } from './state'

const log = (...a: unknown[]) => console.log('[blox:reject]', ...a)
const state = loadState()
const pc = publicClient()
const agent = signer('AGENT').address
const USDC = SEPOLIA.tokens.USDC.address
if (state.txs.rejectDirect && !process.argv.includes('--again')) {
  log('already recorded:', state.txs.rejectDirect.hash, '(pass --again for another)')
  process.exit(0)
}

const schema = (await pc.readContract({ address: state.account, abi: accountAbi, functionName: 'getFunctionSchema', args: [EXEC.transfer], account: state.owner })) as any
const args = [USDC, 0n, EXEC.transfer, encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [agent, parseUnits('1', 6)]), 100_000n, schema.operationType] as const
const data = encodeFunctionData({ abi: accountAbi, functionName: 'executeWithTimeLock', args })
const balBefore = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [state.account] })

// Pre-flight: it must fail for the whitelist reason, not for a missing permission.
let reason = ''
try {
  await pc.call({ account: agent, to: state.account, data })
} catch (e) {
  reason = explainRevert(e)
}
log('pre-flight eth_call:', reason || 'did NOT revert')
if (!reason.startsWith('TargetNotWhitelisted')) throw new Error(`expected TargetNotWhitelisted, got ${reason || 'success'}`)

const hash = await walletClient('AGENT').sendTransaction({ to: state.account, data, gas: 300_000n })
const r = await pc.waitForTransactionReceipt({ hash })
if (r.status !== 'reverted') throw new Error(`direct transfer request was mined with status ${r.status}`)
recordTx(state, 'rejectDirect', { hash, block: Number(r.blockNumber) }, 'blox:reject')

// Replay the mined transaction at its own block: same revert data the chain produced.
let replay = ''
try {
  await pc.call({ account: agent, to: state.account, data, gas: 300_000n, blockNumber: r.blockNumber - 1n })
} catch (e) {
  replay = explainRevert(e)
}
const balAfter = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: 'balanceOf', args: [state.account], blockNumber: r.blockNumber })
if (balAfter !== balBefore) throw new Error('account USDC balance changed')
log(`mined and reverted (status 0, gas used ${r.gasUsed}); replay at block ${r.blockNumber - 1n}: ${replay}; account USDC unchanged`)
if (isLive()) log(`trace: cast run ${hash} --rpc-url ${SEPOLIA.rpcUrl}`)
