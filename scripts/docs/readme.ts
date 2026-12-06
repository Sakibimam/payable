// Regenerates README.md from the repo's own state: deployments/*.json, ledger/payments.jsonl,
// web/DEPLOY_URL, lib/config.ts limits and the current line numbers of every call site it links.
// Then polls every linked transaction to a receipt on Sepolia. Run: npx tsx scripts/docs/readme.ts
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { LIMITS, SLIPPAGE_BPS, SEPOLIA, V4_FEE_TIERS, PAYMENT_PREFERENCE_KEY } from '../../lib/config.ts'

const root = new URL('../..', import.meta.url).pathname
const rd = (p: string) => readFileSync(join(root, p), 'utf8')
const has = (p: string) => existsSync(join(root, p))
const fail = (m: string): never => { console.error('readme: ' + m); process.exit(1) }
const B = '§'

const remote = (() => {
  try {
    const u = execSync('git remote get-url origin', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const m = u.match(/github\.com[:/](.+?)(\.git)?$/)
    return m ? 'https://github.com/' + m[1] + '/blob/main/' : ''
  } catch { return '' }
})()
const link = (file: string, line: number) => remote + file + '#L' + line

function files(dir: string): string[] {
  if (!has(dir)) return []
  return readdirSync(join(root, dir)).sort().flatMap(f => {
    const p = dir + '/' + f
    if (statSync(join(root, p)).isDirectory()) return files(p)
    return /\.(ts|sol)$/.test(f) && !/\.test\.ts$|\.t\.sol$/.test(f) ? [p] : []
  })
}
// First line matching re in the given files or dirs. A missing call site fails the README build.
function site(where: string[], re: RegExp, what: string): string {
  for (const f of where.flatMap(w => (/\.\w+$/.test(w) ? [w] : files(w)))) {
    if (!has(f)) continue
    const i = rd(f).split('\n').findIndex(l => re.test(l))
    if (i >= 0) return '[' + f + '#L' + (i + 1) + '](' + link(f, i + 1) + ')'
  }
  return fail('no call site for ' + what + ' (' + re + ')')
}

const PR = 'contracts/src/PayRouter.sol'
const S = {
  pay: site([PR], /function pay\(/, 'PayRouter.pay'),
  capCheck: site([PR], /amountIn > cap\)/, 'cap check'),
  payHeld: site([PR], /function payHeld\(/, 'PayRouter.payHeld'),
  heldCheck: site([PR], /amountIn > heldMax\)/, 'heldMax check'),
  dailyCheck: site([PR], /revert OverDailyLimit/, 'daily cap check'),
  onlyAccount: site([PR], /msg.sender != account/, 'onlyAccount'),
  unlock: site([PR], /poolManager\.unlock\(/, 'PoolManager.unlock'),
  swap: site([PR], /poolManager\.swap\(/, 'PoolManager.swap'),
  settle: site([PR], /poolManager\.settle\(/, 'PoolManager.settle'),
  take: site([PR], /poolManager\.take\(/, 'PoolManager.take'),
  refund: site([PR], /spent < p\.amountIn/, 'partial-fill refund'),
  paid: site([PR], /emit Paid\(/, 'Paid event'),
  quoter: site(['lib/agent'], /quoteExactInputSingle'/, 'V4Quoter call'),
  tiers: site(['lib/agent'], /V4_FEE_TIERS\.map/, 'fee tier discovery'),
  parse: site(['lib/ensip31.ts'], /export function parsePaymentPreference/, 'ENSIP-31 parser'),
  resolve: site(['lib/ens'], /export async function resolvePreference/, 'resolvePreference'),
  universal: site(['lib/ens'], /functionName: 'resolve'/, 'UniversalResolver.resolve'),
  setData: site(['lib/ens/write.ts'], /functionName: 'setData'/, 'setData (ENSIP-24)'),
  eac: site(['lib/ens'], /functionName: 'grantSetterRoles'/, 'EAC grant'),
  agentRecords: site(['lib/ens/write.ts'], /functionName: 'setText'/, 'ENSIP-26 text records'),
  link: site(['lib/ens/ensip25.ts'], /export async function verifyAgentLink/, 'ENSIP-25 verification'),
  gate: site(['lib/agent/index.ts'], /ENSIP-25 gate/, 'ENSIP-25 payer gate'),
  registerAgent: site(['lib/ens/agents.ts'], /export async function registerAgentIdentity/, 'ERC-8004 registration'),
  prefs: site(['lib/ens/prefs-agent.ts'], /export async function reconcilePreference/, 'self-updating preference'),
  fleetSpawn: site(['lib/ens/fleet.ts'], /export async function spawnSubname/, 'fleet spawn'),
  fleetPrune: site(['lib/ens/fleet.ts'], /export async function pruneSubname/, 'fleet prune'),
  owned: site(['lib/ens/ensip28.ts'], /export async function resolveOwnedAccounts/, 'ENSIP-28 verification'),
  order: site(['lib/agent'], /for \(const e of r\.preference\.entries\)/, 'record order loop'),
  ignored: site(['lib/agent'], /empty or malformed record is ignored/, 'malformed fallback'),
  mode: site(['lib/agent'], /export function modeFor/, 'pay/hold/refuse'),
  settleCheck: site(['lib/agent'], /async function settle\(/, 'settlement post-condition'),
  timelock: site(['lib/blox', 'scripts/blox'], /functionName: 'executeWithTimeLock'/, 'executeWithTimeLock'),
  approve: site(['lib/blox', 'scripts/blox'], /approveTimeLockExecutionWithMetaTx/, 'owner approval'),
  metaReq: site(['lib/blox', 'scripts/blox'], /export async function metaRequestAndApprove/, 'agent meta-tx pay'),
  whitelist: site(['lib/blox', 'scripts/blox'], /whitelist: \(/, 'target whitelist'),
  mcp: site(['mcp'], /'pay'/, 'MCP pay tool'),
}

const usdc = (n: bigint) => (Number(n) / 1e6).toString()
const deployUrl = has('web/DEPLOY_URL') ? rd('web/DEPLOY_URL').trim() : ''
type Tx = { hash: string; block: number }
const load = (p: string) => (has(p) ? JSON.parse(rd(p)) : null)
const payer = load('deployments/payer.sepolia.json')
const ens = load('deployments/ens.sepolia.json')
const ledger: any[] = has('ledger/payments.jsonl') ? rd('ledger/payments.jsonl').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []
const ex = SEPOLIA.explorer
const NAME = ens?.payeeName ?? 'name.eth'
const addr = (a: string) => '[' + a + '](' + ex + '/address/' + a + ')'

const LABEL: Record<string, string> = {
  mint: 'Bloxchain BasicAccount minted from the official BasicFactory',
  deployPayRouter: 'PayRouter deployed (per-payment cap, daily cap and held maximum immutable)',
  deployPayRouterRetired: 'First PayRouter (per-payment cap only), now retired: no whitelist entry, allowance 0',
  rewhitelist: 'Guard batch: current PayRouter whitelisted, retired router removed',
  approveRouter: 'Account approves PayRouter to pull USDC',
  revokeOldRouter: 'Account sets the retired router allowance to 0',
  heldRequestSetup: 'First held request (setup run on the first router)',
  heldApproveSetup: 'Owner approves the first held request',
  overBudget: 'Agent signs an under-cap payment above what is left of the daily budget: PayRouter reverts OverDailyLimit, Bloxchain records FAILED, no USDC moves',
  whitelist: 'PayRouter pay / payHeld whitelisted as the only target of the account',
  roles: 'Agent role granted pay and request-held only',
  fund: 'Governed account funded with USDC',
  heldRequest: 'Agent requests a payment above the cap: held in the Bloxchain time lock',
  heldApprove: 'Owner approves the held payment: Uniswap v4 swap, payee receives the asset',
  rejectDirect: 'Agent attempts a direct USDC transfer: reverts on-chain (TargetNotWhitelisted)',
  deployPayeeResolver: 'Payee resolver deployed (ENSv2 PermissionedResolver, ENSIP-24 data records)',
  registerPayee: 'Payee name registered on ENSv2',
  setPayeeAddr: 'Payee addr record set',
  setPreference: 'ENSIP-31 payment-preference record published (ENSIP-24 data record)',
  grantAgent: 'Enhanced Access Control: payee agent may set only payment-preference',
  agentUpdate: 'Payee agent updates the preference under its scoped grant',
  setMalformed: 'Malformed ENSIP-31 record published on a second name (ignored by every payer)',
  agentRecords: 'ENSIP-26 agent records for the payer agent',
}
function txTable(d: any): string {
  if (!d?.txs) return ''
  const rows = Object.entries(d.txs as Record<string, Tx>).map(([k, t]) =>
    '| ' + (LABEL[k] ?? k) + ' | [' + t.hash.slice(0, 10) + '...](' + ex + '/tx/' + t.hash + ') | ' + t.block + ' |')
  return '| Step | Transaction | Block |\n|---|---|---|\n' + rows.join('\n')
}
const txl = (t: Tx) => '[' + t.hash.slice(0, 10) + '...](' + ex + '/tx/' + t.hash + ')'
const ledgerRows = ledger.filter(e => e.txHash || e.kind === 'rejected').map(e =>
  '| ' + e.kind + ' | ' + e.name + ' | ' + usdc(BigInt(e.amountIn)) + ' USDC | ' + (e.kind === 'rejected' ? 'refused before any transaction' : e.status) + ' | ' + (e.txHash ? '[' + e.txHash.slice(0, 10) + '...](' + ex + '/tx/' + e.txHash + ')' : 'none sent') + ' |')

const fees = V4_FEE_TIERS.map(t => t.fee + '/' + t.tickSpacing).join(', ')
const KEY = B + PAYMENT_PREFERENCE_KEY + B

const md = [
'# Payable',
'',
'**Get paid the way your ENS name says.** A payee publishes an ENSIP-31 payment preference on their ENS name. An AI agent told "pay ' + NAME + ' 5 USDC" reads it, converts on Uniswap v4, and delivers the asset the payee asked for, from a Bloxchain governed account that can call exactly one contract.',
'',
deployUrl ? 'Live demo: **' + deployUrl + '**' : '',
'',
has('docs/media/payable-demo.mp4') ? 'Demo video (2 min, every step on Sepolia: an allowed payment, a held payment the owner approves, a direct transfer rejected on-chain, an over-budget payment stopped by PayRouter): ' + (deployUrl ? '**' + deployUrl.replace(/\/$/, '') + '/demo.mp4**, also ' : '') + '[docs/media/payable-demo.mp4](docs/media/payable-demo.mp4)' : '',
'',
'Everything runs on Ethereum Sepolia: ENSv2 resolvers, the Uniswap v4 PoolManager, the official Bloxchain BasicFactory. Every step below links its transaction.',
'',
'## What it does',
'',
'1. **The payee speaks once.** The payee publishes an ordered list of ERC-7930 assets (WETH on Sepolia, then USDC on Sepolia) as the ENSIP-24 data record ' + KEY + ', and can delegate that single record to their own agent with ENSv2 Enhanced Access Control.',
'2. **The payer agent obeys it.** Claude calls the Payable MCP tool. The planner parses the record spec-exactly (one malformed entry rejects the whole record), quotes Uniswap v4 live next to the Uniswap Trading API, and pays through PayRouter, which swaps USDC into the asset the payee chose and §take§s it straight to the payee in one transaction.',
'3. **The account governs the agent.** The agent holds a Bloxchain role, not a wallet. Up to ' + usdc(LIMITS.cap) + ' USDC a payment and ' + usdc(LIMITS.dailyCap) + ' USDC a day it pays at once, both enforced by PayRouter on-chain. Above that, up to ' + usdc(LIMITS.heldMax) + ' USDC the payment is an owner-gated hold: the agent can only request it, and it executes when the owner signs, either from the CLI or from the web queue. The owner approval is the Bloxchain meta-transaction fast path, which skips §releaseTime§ by design; the ' + (payer ? payer.timeLockPeriodSec / 3600 : 24) + ' hour §releaseTime§ applies to non-meta-transaction execution, not to this path. The owner signs EIP-712 typed data in their wallet and [server/relay.ts](server/relay.ts) checks the signer against the account before the broadcaster submits it. Anything else, including a direct token transfer, reverts on-chain.',
'4. **The name proves the agent behind it.** Before it pays, the planner verifies the payee name against the ERC-8004 Identity Registry in both directions (ENSIP-25): the registry entry claims the name and the name attests the entry. A name that fails either direction is refused and the refusal is ledgered.',
'5. **The payee agent keeps the record current.** It holds an Enhanced Access Control grant on §payment-preference§ alone, reads the payee\'s live WETH balance against the goal published on the name, and rewrites the ENSIP-31 record; the next payment follows it.',
'6. **Agents are a subtree.** §payable-agents.eth§ owns a registry of subnames, one per payee agent, each with its account, preference, ENSIP-26 records pointing at the MCP endpoint, ENSIP-25 link and ENSIP-28 owned account with signed consent. The manager spawns and prunes them.',
'',
'## What is new',
'',
'ENS payment records exist already: bb84.eth publishes an ENSIP-31 record and proposes payments for a person to confirm, and zerohuman.eth takes payment at an ENS name with an ENSIP-25 agent registration. PAYABLE adds the two things a record alone does not do. **Conversion**: the payer converts into the asset the payee published, on Uniswap v4, inside the payment transaction. **Governance**: the payer is a Bloxchain account whose only target is PayRouter, which binds the ENS-resolved recipient, the per-payment cap, the daily budget and the held maximum on-chain, so the agent never holds a wallet.',
'',
'## Architecture',
'',
'§§§',
'  ENS (Sepolia ENSv2)                       Payer side',
'  ENSIP-31 payment-preference  ─┐',
'   (ENSIP-24 data record)        │   ┌──────────────────────────┐',
'  addr record                    ├──▶│ Agent planner (MCP tool) │  Claude: "pay ' + NAME + ' 5 USDC"',
'  EAC grant: payee agent may     │   │ record order, malformed  │',
'   set only that record         ─┘   │ ignored, V4Quoter quote, │',
'  ENSIP-26 agent records             │ pay / hold / refuse      │',
'                                     └────────────┬─────────────┘',
'                                                  │ meta-tx (agent role) / owner approval',
'                                     ┌────────────▼─────────────┐',
'                                     │ Bloxchain BasicAccount   │  holds USDC; only target:',
'                                     │ RBAC + GuardController   │  PayRouter.pay / payHeld',
'                                     │ owner-gated hold         │  anything else: TargetNotWhitelisted',
'                                     └────────────┬─────────────┘',
'                                     ┌────────────▼─────────────┐',
'                                     │ PayRouter                │  cap, dailyCap, heldMax, minAmountOut',
'                                     └────────────┬─────────────┘',
'                                     ┌────────────▼─────────────┐',
'                                     │ Uniswap v4 PoolManager   │  unlock, swap, settle, take(payee)',
'                                     └──────────────────────────┘',
'§§§',
'',
'## Decision model',
'',
'Every payment request ends in exactly one outcome, decided from on-chain reads pinned to one block:',
'',
'| Condition | Outcome |',
'|---|---|',
'| Record valid | The record parses spec-exactly (ENSIP-31 is Draft), then PAYABLE applies its asset-order extension: entries are tried in the order the payee published (WETH first, USDC fallback) and the first entry on Sepolia with a live Uniswap v4 route is paid (' + S.order + ') |',
'| Record malformed or empty | ENSIP-31 ignores the whole record: the payer pays the sent asset (USDC) to the addr record, never a guessed chain (' + S.ignored + ', parser ' + S.parse + ') |',
'| Amount up to ' + usdc(LIMITS.cap) + ' USDC (cap) and within what is left of the ' + usdc(LIMITS.dailyCap) + ' USDC day (dailyCap) | **Pay** at once through §PayRouter.pay§, both checked on-chain (' + S.capCheck + ', ' + S.dailyCheck + ') |',
'| Above the cap or the day\'s remaining budget, up to ' + usdc(LIMITS.heldMax) + ' USDC (heldMax) | **Hold** (owner-gated): the agent can only request §payHeld§ through Bloxchain; it executes when the owner signs the meta-transaction approval, or is cancelled (' + S.heldCheck + ') |',
'| Above ' + usdc(LIMITS.heldMax) + ' USDC | **Refuse** before any transaction, recorded in the ledger (' + S.mode + ') |',
'| Any call other than PayRouter | **Revert** on-chain: the account whitelists only §pay§ and §payHeld§ on PayRouter |',
'',
'Price protection: §minAmountOut§ is the live V4Quoter quote minus ' + SLIPPAGE_BPS / 100 + '%, enforced in PayRouter. Pools are discovered live by quoting every standard fee tier (' + fees + ', hookless). A payment counts as done only when the receipt succeeds, exactly one matching §Paid§ event is emitted and the payee balance rose by at least §minAmountOut§ (' + S.settleCheck + '). Limits live in §lib/config.ts§ and are immutable in the deployed PayRouter.',
'',
'## Where each sponsor is load-bearing',
'',
'**Uniswap v4 and the Uniswap Trading API** (the conversion is the payment). Developer feedback from this build: [FEEDBACK.md](FEEDBACK.md).',
'',
'- PayRouter enters the PoolManager with §unlock§ ' + S.unlock + ', swaps in the callback ' + S.swap + ', settles the USDC ' + S.settle + ' and §take§s the output straight to the payee ' + S.take + '.',
'- USDC the swap does not consume at the price limit goes back to the account ' + S.refund + '; the §Paid§ event is the receipt ' + S.paid + '.',
'- Live quotes from the V4Quoter ' + S.quoter + ' across fee tiers ' + S.tiers + '.',
'- The Uniswap Trading API quotes the same swap for the same payee asset ([lib/uniswap/api.ts](lib/uniswap/api.ts)): §check_approval§ then §quote§, returning request id, routing type, route hops, output and quote time. The live site shows that quote beside the on-chain V4Quoter quote and the gap between the two outputs ([server/quote.ts](server/quote.ts), §GET /api/quote§, §pnpm uniswap:quote§). Every Trading API call carries the §x-agent-info§ header: §decision_origin§ is §autonomous§ for an agent-initiated payment and §human_mediated§ for an owner-gated hold. The key stays in the server environment.',
'',
'**Bloxchain** (the agent is governed, not trusted):',
'- PayRouter only answers the governed account ' + S.onlyAccount + '; §pay§ ' + S.pay + ' and §payHeld§ ' + S.payHeld + '.',
'- Agent payments go through Bloxchain meta-transactions under the agent role ' + S.metaReq + '; held payments are requested with §executeWithTimeLock§ ' + S.timelock + ' and the owner decides with the meta-transaction approval ' + S.approve + '.',
'- The target whitelist of the account is set in one guard-config batch ' + S.whitelist + '.',
'',
'**ENS** (the payee decides, the name is the source of truth):',
'- ENSIP-31 / ERC-7930 parser with whole-record rejection ' + S.parse + '; resolution through the ENSv2 UniversalResolver ' + S.universal + ', ' + S.resolve + '.',
'- Publishing the ENSIP-24 data record ' + S.setData + ', the Enhanced Access Control grant scoped to ' + KEY + ' ' + S.eac + ', ENSIP-26 agent records ' + S.agentRecords + '.',
'- ENSIP-25: the payer verifies a name against the ERC-8004 Identity Registry in both directions before it pays ' + S.link + '; a name whose link does not verify is refused in the planner ' + S.gate + '. Agents register themselves ' + S.registerAgent + '.',
'- The payee\'s own agent rewrites the ENSIP-31 record from live state under its Enhanced Access Control grant ' + S.prefs + '; the goal it follows is the ' + B + 'payment-target' + B + ' text record on the payee name.',
'- Agent fleet as an ENSv2 subtree: subnames spawned in the parent name\'s own UserRegistry ' + S.fleetSpawn + ' and pruned by the manager ' + S.fleetPrune + '; ENSIP-28 owned accounts with signed consent are verified on every read ' + S.owned + '.',
'',
'## On-chain evidence (Sepolia)',
'',
payer ? '### Governed payer\n\nAccount ' + addr(payer.account) + ', PayRouter ' + addr(payer.payRouter) + ', owner ' + addr(payer.owner) + ', agent ' + addr(payer.agent) + '. Cap ' + usdc(BigInt(payer.cap)) + ' USDC per payment, ' + usdc(BigInt(payer.dailyCap ?? 0)) + ' USDC per day, held maximum ' + usdc(BigInt(payer.heldMax)) + ' USDC, time lock ' + payer.timeLockPeriodSec + ' s.\n\n' + txTable(payer) : '',
'',
ens ? '### ENS\n\nPayee **' + ens.payeeName + '** ' + addr(ens.payeeAddress) + ' with resolver ' + addr(ens.payeeResolver) + (ens.payeeAgent ? '; payee agent ' + addr(ens.payeeAgent) : '') + '.' + (ens.malformedName ? ' Malformed record on **' + ens.malformedName + '**.' : '') + (ens.agentName ? ' Payer agent records on **' + ens.agentName + '**.' : '') + '\n\n' + txTable(ens) : '',
'',
ens?.agents ? '### ENSIP-25: agents linked to the ERC-8004 Identity Registry\n\nRegistry [0x8004A818BFB912233c491871b3d84c89A494BD9e](' + ex + '/address/0x8004A818BFB912233c491871b3d84c89A494BD9e). Each agent registers itself, claiming its ENS name in the on-chain §ens§ metadata; the name owner answers with §agent-registration[<ERC-7930 registry>][<agentId>]§. The payer pays a name only when both directions verify.\n\n| Name | ERC-8004 agent id | Registered | Registration file | Name attests entry |\n|---|---|---|---|---|\n' + Object.entries(ens.agents as Record<string, any>).map(([n, a]) => '| ' + n + ' | ' + a.agentId + ' | ' + txl(a.register) + ' | ' + txl(a.uri) + ' | ' + txl(a.link) + ' |').join('\n') : '',
'',
ens?.preferenceAgent ? '### The payee agent rewrites its own preference\n\n' + ens.payeeName + ' publishes a WETH goal in §payment-target§. The payee agent holds Enhanced Access Control on §payment-preference§ only: when the live WETH balance meets the goal it writes USDC first, and the next payment follows; when the payee raises the goal it writes WETH first again.\n\n| Agent write | Transaction | Block |\n|---|---|---|\n' + Object.entries(ens.preferenceAgent as Record<string, Tx>).map(([k, t]) => '| ' + k + ' | ' + txl(t) + ' | ' + t.block + ' |').join('\n') : '',
'',
ens?.fleet ? '### Agent fleet under ' + ens.fleet.parent + '\n\nParent registered on ENSv2 ' + txl(ens.fleet.txs.registerParent) + ', its own UserRegistry ' + addr(ens.fleet.subregistry) + ' wired as subregistry ' + txl(ens.fleet.txs.wireSubregistry) + '. Each subname carries its agent account, ENSIP-31 preference, ENSIP-26 records pointing at the live MCP endpoint, the ENSIP-25 link and an ENSIP-28 owned account with the agent\'s signed consent. ghost publishes maya.eth\'s ENS-side attestation for entry ' + (ens.agents?.[ens.payeeName]?.agentId ?? '') + '; the registry names maya.eth, so the payer refuses ghost and the refusal sits in the ledger. weak is spawned, then pruned: its label is available again and its records are empty.\n\n| Subname | Account | ERC-8004 id | Spawned | Records | Preference grant |\n|---|---|---|---|---|---|\n' + Object.values(ens.fleet.agents as Record<string, any>).map(a => '| ' + a.name + (a.txs.prune ? ' (pruned ' + txl(a.txs.prune) + ')' : '') + ' | ' + addr(a.account) + ' | ' + (a.agentId ?? '') + ' | ' + txl(a.txs.spawn) + ' | ' + txl(a.txs.records) + ' | ' + (a.txs.grantPreference ? txl(a.txs.grantPreference) : '') + ' |').join('\n') : '',
'',
ledgerRows.length ? '### Payments made by the agent (ledger/payments.jsonl, hash-chained)\n\nEvery entry is hash-linked to the one before it. ' + B + 'pnpm ledger:audit' + B + ' ([lib/ledger/audit.ts](lib/ledger/audit.ts)) checks each entry against its receipt and, the other way round, every ' + B + 'Paid' + B + ' event and held request the account ever produced against the ledger: an edited, dropped or unrecorded payment fails it. Owner decisions taken in the web queue are recorded by ' + B + 'pnpm ledger:sync' + B + ' from the account\'s own events.\n\n| Kind | Payee | Amount | Status | Transaction |\n|---|---|---|---|---|\n' + ledgerRows.join('\n') : '',
'',
'## Setup',
'',
'§§§bash',
'pnpm install',
'cp .env.example .env          # Sepolia keys for owner, broadcaster, agent, payee, payee agent',
'pnpm contracts:test           # PayRouter against a Sepolia fork',
'pnpm test                     # ENSIP-31 vectors, planner, ledger',
'pnpm blox:setup               # fund OWNER with ~0.02 Sepolia ETH first: mint the governed account, deploy PayRouter, whitelist, roles, swap ETH into USDC and fund',
'pnpm ens:register             # register the payee, malformed-demo and agent names on ENSv2',
'pnpm ens:publish              # publish the payee ENSIP-31 record',
'pnpm ens:publish --malformed  # publish a truncated record on the second name',
'pnpm ens:delegate             # Enhanced Access Control: payee agent may set payment-preference only',
'pnpm ens:agent                # ENSIP-26 agent records for the payer agent',
'pnpm ens:registry             # ENSIP-25: register payee agents in ERC-8004 and link their names both ways',
'pnpm ens:fleet                # spawn the payable-agents.eth subtree (ENSIP-26, ENSIP-25, ENSIP-28 per subname)',
'pnpm ens:prefs [--target N]   # the payee agent reconciles payment-preference with the live WETH balance',
'pnpm pay ' + NAME + ' 5          # pay from the command line',
'pnpm uniswap:quote ' + NAME + ' 5  # Uniswap Trading API quote for the same swap, next to the on-chain v4 quote',
'pnpm web:dev                  # payee page, record inspector, approvals',
'§§§',
'',
'## MCP install (Claude Desktop)',
'',
'Add to §~/Library/Application Support/Claude/claude_desktop_config.json§, then ask Claude "pay ' + NAME + ' 5 USDC":',
'',
'§§§json',
'{ "mcpServers": { "payable": { "command": "npx", "args": ["tsx", "/absolute/path/to/payable/mcp/stdio.ts"] } } }',
'§§§',
'',
'Tools: §resolve_payment_preference§, §quote_payment§, §pay§, §list_held_payments§ (' + S.mcp + '). Details in [mcp/README.md](mcp/README.md).',
'',
'## More',
'',
'- [docs/DEMO.md](docs/DEMO.md): the demo script; the recorded video is [docs/media/payable-demo.mp4](docs/media/payable-demo.mp4).',
'- [FEEDBACK.md](FEEDBACK.md): developer feedback for Uniswap and Bloxchain from this build.',
'',
].join('\n').replace(/\n{3,}/g, '\n\n').replaceAll(B, String.fromCharCode(96))

writeFileSync(join(root, 'README.md'), md)

// Poll every linked transaction to a receipt: a hash in the README that never landed is a failure.
const hashes = [...md.matchAll(/\/tx\/(0x[0-9a-fA-F]{64})/g)].map(m => m[1])
let bad = 0
for (const h of hashes) {
  const r: any = await fetch(SEPOLIA.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [h] }) }).then(x => x.json())
  if (!r.result) { console.error('no receipt for ' + h); bad++ } else console.log(h + ' status ' + r.result.status + ' block ' + parseInt(r.result.blockNumber, 16))
}
console.log('README.md written: ' + hashes.length + ' tx links, demo URL ' + (deployUrl || 'missing') + ', payer ' + (payer ? 'yes' : 'missing') + ', ens ' + (ens ? 'yes' : 'missing'))
if (bad) process.exit(1)
