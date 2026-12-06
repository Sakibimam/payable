// pnpm ledger:audit [--json]: hash chain, every entry against its receipt, and every on-chain payment and
// held request of the account against the ledger (lib/ledger/audit.ts).
import { createPublicClient, http, type PublicClient } from 'viem'
import { readLedger } from '../../lib/ledger/index'
import { auditLedger } from '../../lib/ledger/audit'
import { SEPOLIA } from '../../lib/config'

const c = createPublicClient({ chain: SEPOLIA.chain, transport: http(process.env.SEPOLIA_RPC_URL ?? SEPOLIA.rpcUrl) }) as PublicClient
const out = await auditLedger(readLedger(), c)
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 2))
else {
  for (const x of out.checks) console.log(x.ok ? 'ok ' : 'BAD', x.what, x.reason)
  for (const x of out.exceptions) console.log('setup', x)
  console.log(out.ok ? 'ledger audit ok' : 'ledger audit FAILED', JSON.stringify(out.chain))
}
process.exit(out.ok ? 0 : 1)
