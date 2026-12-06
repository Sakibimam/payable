# Payable

## Judge in 2 minutes

- **Live site:** [payable-five.vercel.app](https://payable-five.vercel.app), every figure read from Sepolia in your browser
- **Demo video (2 min):** [payable-five.vercel.app/demo.mp4](https://payable-five.vercel.app/demo.mp4)
- **Ledger:** [hash-chained entries that verify in your browser](https://payable-five.vercel.app/#ledger), source in [ledger/payments.jsonl](ledger/payments.jsonl)
- **Paid:** 5 USDC to maya.eth, settled [0x7a226def...](https://sepolia.etherscan.io/tx/0x7a226def19c6be4cb3923353d7c74b15ddf8ed982bebb0c46224c6f81c981ac1)
- **Held, then released by the owner:** [request 0x7e9ff115...](https://sepolia.etherscan.io/tx/0x7e9ff1153cfca183a865573ddc6af9032483f5e868caa399085e0ff1ebe3d23c), [approval 0x3843a031...](https://sepolia.etherscan.io/tx/0x3843a031be2d32de07afe50d26f15d180ffb4ed7a5fdc338825d1e172f6edd0b)
- **Direct transfer rejected on-chain (TargetNotWhitelisted):** [0x56b366eb...](https://sepolia.etherscan.io/tx/0x56b366ebaa561e84eaf51dfa81c97a2b7521a7765afb594d3051496763c4eec9)
- **Agent endpoint:** MCP over POST at `https://payable-five.vercel.app/api/mcp`

**Get paid the way your ENS name says.** A payee publishes an ENSIP-31 payment preference on their ENS name. An AI agent told "pay maya.eth 5 USDC" reads it, converts on Uniswap v4, and delivers the asset the payee asked for, from a Bloxchain governed account that can call exactly one contract.

Live demo: **https://payable-five.vercel.app**

Demo video (2 min, every step on Sepolia: an allowed payment, a held payment the owner approves, a direct transfer rejected on-chain, an over-budget payment stopped by PayRouter): **https://payable-five.vercel.app/demo.mp4**, also [docs/media/payable-demo.mp4](docs/media/payable-demo.mp4)

Everything runs on Ethereum Sepolia: ENSv2 resolvers, the Uniswap v4 PoolManager, the official Bloxchain BasicFactory. Every step below links its transaction.

## What it does

1. **The payee speaks once.** The payee publishes an ordered list of ERC-7930 assets (WETH on Sepolia, then USDC on Sepolia) as the ENSIP-24 data record `payment-preference`, and can delegate that single record to their own agent with ENSv2 Enhanced Access Control.
2. **The payer agent obeys it.** Claude calls the Payable MCP tool. The planner parses the record spec-exactly (one malformed entry rejects the whole record), quotes Uniswap v4 live next to the Uniswap Trading API, and pays through PayRouter, which swaps USDC into the asset the payee chose and `take`s it straight to the payee in one transaction.
3. **The account governs the agent.** The agent holds a Bloxchain role, not a wallet. Up to 5 USDC a payment and 10 USDC a day it pays at once, both enforced by PayRouter on-chain. Above that, up to 50 USDC the payment is an owner-gated hold: the agent can only request it, and it executes when the owner signs, either from the CLI or from the web queue. The owner approval is the Bloxchain meta-transaction fast path, which skips `releaseTime` by design; the 24 hour `releaseTime` applies to non-meta-transaction execution, not to this path. The owner signs EIP-712 typed data in their wallet and [server/relay.ts](server/relay.ts) checks the signer against the account before the broadcaster submits it. Anything else, including a direct token transfer, reverts on-chain.
4. **The name proves the agent behind it.** Before it pays, the planner verifies the payee name against the ERC-8004 Identity Registry in both directions (ENSIP-25): the registry entry claims the name and the name attests the entry. A name that fails either direction is refused and the refusal is ledgered.
5. **The payee agent keeps the record current.** It holds an Enhanced Access Control grant on `payment-preference` alone, reads the payee's live WETH balance against the goal published on the name, and rewrites the ENSIP-31 record; the next payment follows it.
6. **Agents are a subtree.** `payable-agents.eth` owns a registry of subnames, one per payee agent, each with its account, preference, ENSIP-26 records pointing at the MCP endpoint, ENSIP-25 link and ENSIP-28 owned account with signed consent. The manager spawns and prunes them.

## What is new

ENS payment records exist already: bb84.eth publishes an ENSIP-31 record and proposes payments for a person to confirm, and zerohuman.eth takes payment at an ENS name with an ENSIP-25 agent registration. PAYABLE adds the two things a record alone does not do. **Conversion**: the payer converts into the asset the payee published, on Uniswap v4, inside the payment transaction. **Governance**: the payer is a Bloxchain account whose only target is PayRouter, which binds the ENS-resolved recipient, the per-payment cap, the daily budget and the held maximum on-chain, so the agent never holds a wallet.

## Architecture

```
  ENS (Sepolia ENSv2)                       Payer side
  ENSIP-31 payment-preference  ─┐
   (ENSIP-24 data record)        │   ┌──────────────────────────┐
  addr record                    ├──▶│ Agent planner (MCP tool) │  Claude: "pay maya.eth 5 USDC"
  EAC grant: payee agent may     │   │ record order, malformed  │
   set only that record         ─┘   │ ignored, V4Quoter quote, │
  ENSIP-26 agent records             │ pay / hold / refuse      │
                                     └────────────┬─────────────┘
                                                  │ meta-tx (agent role) / owner approval
                                     ┌────────────▼─────────────┐
                                     │ Bloxchain BasicAccount   │  holds USDC; only target:
                                     │ RBAC + GuardController   │  PayRouter.pay / payHeld
                                     │ owner-gated hold         │  anything else: TargetNotWhitelisted
                                     └────────────┬─────────────┘
                                     ┌────────────▼─────────────┐
                                     │ PayRouter                │  cap, dailyCap, heldMax, minAmountOut
                                     └────────────┬─────────────┘
                                     ┌────────────▼─────────────┐
                                     │ Uniswap v4 PoolManager   │  unlock, swap, settle, take(payee)
                                     └──────────────────────────┘
```

## Decision model

Every payment request ends in exactly one outcome, decided from on-chain reads pinned to one block:

| Condition | Outcome |
|---|---|
| Record valid | The record parses spec-exactly (ENSIP-31 is Draft), then PAYABLE applies its asset-order extension: entries are tried in the order the payee published (WETH first, USDC fallback) and the first entry on Sepolia with a live Uniswap v4 route is paid ([lib/agent/index.ts#L65](https://github.com/Sakibimam/payable/blob/main/lib/agent/index.ts#L65)) |
| Record malformed or empty | ENSIP-31 ignores the whole record: the payer pays the sent asset (USDC) to the addr record, never a guessed chain ([lib/agent/index.ts#L74](https://github.com/Sakibimam/payable/blob/main/lib/agent/index.ts#L74), parser [lib/ensip31.ts#L70](https://github.com/Sakibimam/payable/blob/main/lib/ensip31.ts#L70)) |
| Amount up to 5 USDC (cap) and within what is left of the 10 USDC day (dailyCap) | **Pay** at once through `PayRouter.pay`, both checked on-chain ([contracts/src/PayRouter.sol#L79](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L79), [contracts/src/PayRouter.sol#L82](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L82)) |
| Above the cap or the day's remaining budget, up to 50 USDC (heldMax) | **Hold** (owner-gated): the agent can only request `payHeld` through Bloxchain; it executes when the owner signs the meta-transaction approval, or is cancelled ([contracts/src/PayRouter.sol#L95](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L95)) |
| Above 50 USDC | **Refuse** before any transaction, recorded in the ledger ([lib/agent/index.ts#L37](https://github.com/Sakibimam/payable/blob/main/lib/agent/index.ts#L37)) |
| Any call other than PayRouter | **Revert** on-chain: the account whitelists only `pay` and `payHeld` on PayRouter |

Price protection: `minAmountOut` is the live V4Quoter quote minus 1%, enforced in PayRouter. Pools are discovered live by quoting every standard fee tier (100/1, 500/10, 3000/60, 10000/200, hookless). A payment counts as done only when the receipt succeeds, exactly one matching `Paid` event is emitted and the payee balance rose by at least `minAmountOut` ([lib/agent/execute.ts#L33](https://github.com/Sakibimam/payable/blob/main/lib/agent/execute.ts#L33)). Limits live in `lib/config.ts` and are immutable in the deployed PayRouter.

## Where each sponsor is load-bearing

**Uniswap v4 and the Uniswap Trading API** (the conversion is the payment). Developer feedback from this build: [FEEDBACK.md](FEEDBACK.md).

- PayRouter enters the PoolManager with `unlock` [contracts/src/PayRouter.sol#L107](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L107), swaps in the callback [contracts/src/PayRouter.sol#L127](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L127), settles the USDC [contracts/src/PayRouter.sol#L143](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L143) and `take`s the output straight to the payee [contracts/src/PayRouter.sol#L144](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L144).
- USDC the swap does not consume at the price limit goes back to the account [contracts/src/PayRouter.sol#L109](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L109); the `Paid` event is the receipt [contracts/src/PayRouter.sol#L112](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L112).
- Live quotes from the V4Quoter [lib/agent/route.ts#L7](https://github.com/Sakibimam/payable/blob/main/lib/agent/route.ts#L7) across fee tiers [lib/agent/route.ts#L32](https://github.com/Sakibimam/payable/blob/main/lib/agent/route.ts#L32).
- The Uniswap Trading API quotes the same swap for the same payee asset ([lib/uniswap/api.ts](lib/uniswap/api.ts)): `check_approval` then `quote`, returning request id, routing type, route hops, output and quote time. The live site shows that quote beside the on-chain V4Quoter quote and the gap between the two outputs ([server/quote.ts](server/quote.ts), `GET /api/quote`, `pnpm uniswap:quote`). Every Trading API call carries the `x-agent-info` header: `decision_origin` is `autonomous` for an agent-initiated payment and `human_mediated` for an owner-gated hold. The key stays in the server environment.

**Bloxchain** (the agent is governed, not trusted):
- PayRouter only answers the governed account [contracts/src/PayRouter.sol#L74](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L74); `pay` [contracts/src/PayRouter.sol#L78](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L78) and `payHeld` [contracts/src/PayRouter.sol#L94](https://github.com/Sakibimam/payable/blob/main/contracts/src/PayRouter.sol#L94).
- Agent payments go through Bloxchain meta-transactions under the agent role [lib/blox/ops.ts#L137](https://github.com/Sakibimam/payable/blob/main/lib/blox/ops.ts#L137); held payments are requested with `executeWithTimeLock` [lib/blox/ops.ts#L193](https://github.com/Sakibimam/payable/blob/main/lib/blox/ops.ts#L193) and the owner decides with the meta-transaction approval [lib/blox/governance.ts#L26](https://github.com/Sakibimam/payable/blob/main/lib/blox/governance.ts#L26).
- The target whitelist of the account is set in one guard-config batch [lib/blox/governance.ts#L144](https://github.com/Sakibimam/payable/blob/main/lib/blox/governance.ts#L144).

**ENS** (the payee decides, the name is the source of truth):
- ENSIP-31 / ERC-7930 parser with whole-record rejection [lib/ensip31.ts#L70](https://github.com/Sakibimam/payable/blob/main/lib/ensip31.ts#L70); resolution through the ENSv2 UniversalResolver [lib/ens/index.ts#L47](https://github.com/Sakibimam/payable/blob/main/lib/ens/index.ts#L47), [lib/ens/index.ts#L72](https://github.com/Sakibimam/payable/blob/main/lib/ens/index.ts#L72).
- Publishing the ENSIP-24 data record [lib/ens/write.ts#L45](https://github.com/Sakibimam/payable/blob/main/lib/ens/write.ts#L45), the Enhanced Access Control grant scoped to `payment-preference` [lib/ens/write.ts#L72](https://github.com/Sakibimam/payable/blob/main/lib/ens/write.ts#L72), ENSIP-26 agent records [lib/ens/write.ts#L105](https://github.com/Sakibimam/payable/blob/main/lib/ens/write.ts#L105).
- ENSIP-25: the payer verifies a name against the ERC-8004 Identity Registry in both directions before it pays [lib/ens/ensip25.ts#L69](https://github.com/Sakibimam/payable/blob/main/lib/ens/ensip25.ts#L69); a name whose link does not verify is refused in the planner [lib/agent/index.ts#L58](https://github.com/Sakibimam/payable/blob/main/lib/agent/index.ts#L58). Agents register themselves [lib/ens/agents.ts#L14](https://github.com/Sakibimam/payable/blob/main/lib/ens/agents.ts#L14).
- The payee's own agent rewrites the ENSIP-31 record from live state under its Enhanced Access Control grant [lib/ens/prefs-agent.ts#L30](https://github.com/Sakibimam/payable/blob/main/lib/ens/prefs-agent.ts#L30); the goal it follows is the `payment-target` text record on the payee name.
- Agent fleet as an ENSv2 subtree: subnames spawned in the parent name's own UserRegistry [lib/ens/fleet.ts#L46](https://github.com/Sakibimam/payable/blob/main/lib/ens/fleet.ts#L46) and pruned by the manager [lib/ens/fleet.ts#L78](https://github.com/Sakibimam/payable/blob/main/lib/ens/fleet.ts#L78); ENSIP-28 owned accounts with signed consent are verified on every read [lib/ens/ensip28.ts#L55](https://github.com/Sakibimam/payable/blob/main/lib/ens/ensip28.ts#L55).

## On-chain evidence (Sepolia)

### Governed payer

Account [0x96b96845312925fEf0164160622C0D293BC8cdC2](https://sepolia.etherscan.io/address/0x96b96845312925fEf0164160622C0D293BC8cdC2), PayRouter [0xfa75d2e74cc941587df39225c57dd8fc53e7c2df](https://sepolia.etherscan.io/address/0xfa75d2e74cc941587df39225c57dd8fc53e7c2df), owner [0x9e38Cc6a604e8F9b8F66f35DAFA72a4A2aC2657e](https://sepolia.etherscan.io/address/0x9e38Cc6a604e8F9b8F66f35DAFA72a4A2aC2657e), agent [0x2eECf9EE31007D0d1b450A4526Ed68A3a1D84730](https://sepolia.etherscan.io/address/0x2eECf9EE31007D0d1b450A4526Ed68A3a1D84730). Cap 5 USDC per payment, 10 USDC per day, held maximum 50 USDC, time lock 86400 s.

| Step | Transaction | Block |
|---|---|---|
| Bloxchain BasicAccount minted from the official BasicFactory | [0xb160725a...](https://sepolia.etherscan.io/tx/0xb160725af3edecbb93c24f91d44f1a1ae40792cb56db3f6aaa1f786780b14720) | 12280413 |
| PayRouter deployed (per-payment cap, daily cap and held maximum immutable) | [0x2b3fd7b6...](https://sepolia.etherscan.io/tx/0x2b3fd7b6bfccc3b1cea7c532dc7a0ff8bfe101a47e8ea8adcff4d6edce0940a9) | 12280805 |
| PayRouter pay / payHeld whitelisted as the only target of the account | [0x18777182...](https://sepolia.etherscan.io/tx/0x18777182ad6093dc6e22a1ff09b274f4ede9e0e7f6e7536e77862b5346d8e004) | 12280419 |
| Agent role granted pay and request-held only | [0xfb254300...](https://sepolia.etherscan.io/tx/0xfb2543003e225407255d095d0bbc74baefa53cf0677f0922cd09ad02f46b4ab5) | 12280420 |
| Account approves PayRouter to pull USDC | [0x5b95b2b1...](https://sepolia.etherscan.io/tx/0x5b95b2b13b136996e7630423dfb686bf0b682c1da7682a2f5546639b9056bd52) | 12280807 |
| Governed account funded with USDC | [0x4d817988...](https://sepolia.etherscan.io/tx/0x4d8179882155eaa8db28d6b98ae9e939a853a4df64ece28b54a63c132a45b7f5) | 12280690 |
| Agent requests a payment above the cap: held in the Bloxchain time lock | [0x83aa5824...](https://sepolia.etherscan.io/tx/0x83aa5824219e8de23842d24cedbafa3da12bd32732d127c0305602adb5b68674) | 12280812 |
| Owner approves the held payment: Uniswap v4 swap, payee receives the asset | [0x0d0c48b8...](https://sepolia.etherscan.io/tx/0x0d0c48b8c2e91c13f527a8288451f75ca72e13020cd9a69d1070889cabd5302b) | 12280813 |
| Agent attempts a direct USDC transfer: reverts on-chain (TargetNotWhitelisted) | [0x56b366eb...](https://sepolia.etherscan.io/tx/0x56b366ebaa561e84eaf51dfa81c97a2b7521a7765afb594d3051496763c4eec9) | 12280426 |
| First PayRouter (per-payment cap only), now retired: no whitelist entry, allowance 0 | [0xd1ebfa1b...](https://sepolia.etherscan.io/tx/0xd1ebfa1ba98073c7b073c5498e0dfb3e848de9130b4b440fdccb74c85f52ba95) | 12280415 |
| Guard batch: current PayRouter whitelisted, retired router removed | [0x08d28d2e...](https://sepolia.etherscan.io/tx/0x08d28d2e4131b0073869bcb128170b25fedafe4edf25d7fd6da84a171555c535) | 12280806 |
| Account sets the retired router allowance to 0 | [0x0a9c13de...](https://sepolia.etherscan.io/tx/0x0a9c13dedfcb436105c57b565ffd7f54ed7f2d68126602ef1ab7fca738cc3fd9) | 12280808 |
| First held request (setup run on the first router) | [0x36b33d0c...](https://sepolia.etherscan.io/tx/0x36b33d0c34aaafdd0eabce6dbe012acb96fa85cb1912d98d59d0c0b4bd508761) | 12280424 |
| Owner approves the first held request | [0x004fb1e1...](https://sepolia.etherscan.io/tx/0x004fb1e1a5e70d46599a50888e51f1a533a08cb9bb537e7808c0d067b9dbc53b) | 12280425 |
| Agent signs an under-cap payment above what is left of the daily budget: PayRouter reverts OverDailyLimit, Bloxchain records FAILED, no USDC moves | [0xe014f312...](https://sepolia.etherscan.io/tx/0xe014f31256e16eb4452ffbe3489afd2566f93ee539ef62e3ce64dac5311be345) | 12280819 |

### ENS

Payee **maya.eth** [0x1dE48031cB46A482850d6ECEa5C1997Bb4E0009C](https://sepolia.etherscan.io/address/0x1dE48031cB46A482850d6ECEa5C1997Bb4E0009C) with resolver [0x1Fd3AC7D8e8a2357B673B20491C9a9f92baDf024](https://sepolia.etherscan.io/address/0x1Fd3AC7D8e8a2357B673B20491C9a9f92baDf024); payee agent [0x10e69E8Bb9f14f5C1Dd05b0A66cDE9e1d63a8BF4](https://sepolia.etherscan.io/address/0x10e69E8Bb9f14f5C1Dd05b0A66cDE9e1d63a8BF4). Malformed record on **omar.eth**. Payer agent records on **payable-agent.eth**.

| Step | Transaction | Block |
|---|---|---|
| Payee resolver deployed (ENSv2 PermissionedResolver, ENSIP-24 data records) | [0x2baae40a...](https://sepolia.etherscan.io/tx/0x2baae40a03e150b035bb956614f7e8a9f33437055862c96f08c8e8a3c95caa0a) | 12280388 |
| Payee name registered on ENSv2 | [0x53af53d5...](https://sepolia.etherscan.io/tx/0x53af53d593b065ebf95fc4bf16871d4250fd8a7a3c7fe8226188fc3794d4b937) | 12280398 |
| Payee addr record set | [0x092508b7...](https://sepolia.etherscan.io/tx/0x092508b706b51ef4e46414b5b9d311a414c3f6a9153745c359835fa5454fa794) | 12280399 |
| registerMalformed | [0xb265a767...](https://sepolia.etherscan.io/tx/0xb265a76775a95b2f84720d9fff09514158a99540431fc48002d9307a6e573b5b) | 12280410 |
| setMalformedAddr | [0xe23f6592...](https://sepolia.etherscan.io/tx/0xe23f6592641ad1bfafb496aa90d7d89a9cb8d04921860329a3d1950988c627da) | 12280411 |
| deployAgentResolver | [0x6661e891...](https://sepolia.etherscan.io/tx/0x6661e89182db43b1c64e5e6bc0ee644dc4f2acd10271279d8bcb2ce0ecd693c0) | 12280412 |
| registerAgent | [0xef7a4b19...](https://sepolia.etherscan.io/tx/0xef7a4b19e184c38767b8d51d88167a1e9a112a0f3000c59af6cd48d0c07cf0db) | 12280422 |
| setAgentAddr | [0x2a7fcaa2...](https://sepolia.etherscan.io/tx/0x2a7fcaa29495bd32e9ef73e06f951da11d4b5e5f7d13033446f9216bc23bef3e) | 12280423 |
| ENSIP-31 payment-preference record published (ENSIP-24 data record) | [0xe7863475...](https://sepolia.etherscan.io/tx/0xe7863475edc1b6bad3323964b4977b51e57feb8632d52338888d32454be79f27) | 12280426 |
| Malformed ENSIP-31 record published on a second name (ignored by every payer) | [0xd0ba19a9...](https://sepolia.etherscan.io/tx/0xd0ba19a9f22429fbf40c670ce4212a620120ca60b0503b10f8907cd83bca85b9) | 12280428 |
| Enhanced Access Control: payee agent may set only payment-preference | [0x53701b90...](https://sepolia.etherscan.io/tx/0x53701b906383158fc1d34666a0e0a9758305b7fb513007cd932763bdd6c0c338) | 12280429 |
| Payee agent updates the preference under its scoped grant | [0xfc40db98...](https://sepolia.etherscan.io/tx/0xfc40db98060c1400b064a6a72c4a57959115bf7f65c22bcef2e7d805ef855ce2) | 12280430 |
| agentDenied | [0xb05955c2...](https://sepolia.etherscan.io/tx/0xb05955c2427d14504a5360043af76d755c2953995a8b37263225f07ca55f4741) | 12280431 |
| ENSIP-26 agent records for the payer agent | [0x2d208654...](https://sepolia.etherscan.io/tx/0x2d2086542e1b9e1fa5c2c72fab3b8bb8711cf73527b126c0ee991c17082520a7) | 12280996 |
| ownedAccounts | [0x74cd8a15...](https://sepolia.etherscan.io/tx/0x74cd8a154b0b7891da8f18d5436c327a99cbf146d1395eb0a1e8d1aacf465192) | 12280997 |

### ENSIP-25: agents linked to the ERC-8004 Identity Registry

Registry [0x8004A818BFB912233c491871b3d84c89A494BD9e](https://sepolia.etherscan.io/address/0x8004A818BFB912233c491871b3d84c89A494BD9e). Each agent registers itself, claiming its ENS name in the on-chain `ens` metadata; the name owner answers with `agent-registration[<ERC-7930 registry>][<agentId>]`. The payer pays a name only when both directions verify.

| Name | ERC-8004 agent id | Registered | Registration file | Name attests entry |
|---|---|---|---|---|
| maya.eth | 12028 | [0x4236577c...](https://sepolia.etherscan.io/tx/0x4236577c4de1f560a0e1695700c95d1bc809058e02721a7ccc8728f79e7bd062) | [0x1fa7aa10...](https://sepolia.etherscan.io/tx/0x1fa7aa10a94a3d65c2f38b8b00a4722e838493ece3f61a2eec4764dc30a0d353) | [0x056bff0b...](https://sepolia.etherscan.io/tx/0x056bff0ba7949f0c32c948bb7f9f8ce859f6cb20ddd8dd08f7e44ede40432280) |
| omar.eth | 12029 | [0x8b23c688...](https://sepolia.etherscan.io/tx/0x8b23c6883daab952f16ff470467106ca1dffecbe39c9000ed645d71812ea0f57) | [0x0d22bcb9...](https://sepolia.etherscan.io/tx/0x0d22bcb9c000bc368a76d89c199d63099c5d6843022579f99f44f6fad06905ce) | [0xde6510bb...](https://sepolia.etherscan.io/tx/0xde6510bb227178b624cc513ae71d65cd5af60ad440a7fdfc662ce88a8bfa6cbd) |

### The payee agent rewrites its own preference

maya.eth publishes a WETH goal in `payment-target`. The payee agent holds Enhanced Access Control on `payment-preference` only: when the live WETH balance meets the goal it writes USDC first, and the next payment follows; when the payee raises the goal it writes WETH first again.

| Agent write | Transaction | Block |
|---|---|---|
| update-1 | [0x36d74278...](https://sepolia.etherscan.io/tx/0x36d7427803fda34d805ed538b3dbe8647af98116cd16898df77947d507eda98e) | 12282024 |
| update-2 | [0x10e95bd4...](https://sepolia.etherscan.io/tx/0x10e95bd4f1b0586aefda382bdedf7e0162e98ace819c2b8285be72248fe74b01) | 12282029 |

### Agent fleet under payable-agents.eth

Parent registered on ENSv2 [0xdc5d8dc2...](https://sepolia.etherscan.io/tx/0xdc5d8dc2ff723de60c73a3a79fb510e6da7263a2bb67df33823c1820e24d31fc), its own UserRegistry [0xA294371FfCd347F85e9174B89b188d5eEEf0C914](https://sepolia.etherscan.io/address/0xA294371FfCd347F85e9174B89b188d5eEEf0C914) wired as subregistry [0x0c99bdfd...](https://sepolia.etherscan.io/tx/0x0c99bdfd1c13aa7c99172e9a4f54dbe8632f75029ab321c61504370826f44ca0). Each subname carries its agent account, ENSIP-31 preference, ENSIP-26 records pointing at the live MCP endpoint, the ENSIP-25 link and an ENSIP-28 owned account with the agent's signed consent. ghost publishes maya.eth's ENS-side attestation for entry 12028; the registry names maya.eth, so the payer refuses ghost and the refusal sits in the ledger. weak is spawned, then pruned: its label is available again and its records are empty.

| Subname | Account | ERC-8004 id | Spawned | Records | Preference grant |
|---|---|---|---|---|---|
| iris.payable-agents.eth | [0xecA97cB667502eCBE4F84E54B3B4a56B39769A8E](https://sepolia.etherscan.io/address/0xecA97cB667502eCBE4F84E54B3B4a56B39769A8E) | 12040 | [0x570126bb...](https://sepolia.etherscan.io/tx/0x570126bb492a4f7c400e1441534279402421c908876d88144fd0deb914cc8c3c) | [0x1aac3a29...](https://sepolia.etherscan.io/tx/0x1aac3a295653043448abcc708dce2f852729fa0466351610ea67c0da021e8fa2) | [0x6570b166...](https://sepolia.etherscan.io/tx/0x6570b166cac243397e2f36462ca28aa6d1ea1f5525531e939791e53fd9da3108) |
| theo.payable-agents.eth | [0x358729433A09E4e839ea108da7b549a468eE9fB8](https://sepolia.etherscan.io/address/0x358729433A09E4e839ea108da7b549a468eE9fB8) | 12041 | [0xb3b98966...](https://sepolia.etherscan.io/tx/0xb3b989660eec430dc1f40b3abd034f00755a9a5879c69b4aeef1d7d6904e541a) | [0xa5ca6d05...](https://sepolia.etherscan.io/tx/0xa5ca6d052eb444a4b072ebd8137f6cb5cdf2a7fbf9a57fcfb45f5155ac9f5e29) | [0x9d9df235...](https://sepolia.etherscan.io/tx/0x9d9df235201eb7a02818180cbede0b433663efe0dc7d4b600527477a295b9a32) |
| ghost.payable-agents.eth | [0x912507599c8e000fd73938a48CbF64FA8e790808](https://sepolia.etherscan.io/address/0x912507599c8e000fd73938a48CbF64FA8e790808) |  | [0x6f6f5a83...](https://sepolia.etherscan.io/tx/0x6f6f5a8355d998f9024431f0a7147034d4caf98f23a041e466e2265a33de5a51) | [0xa3f47139...](https://sepolia.etherscan.io/tx/0xa3f4713960d5f3b710476c7a44f9b5dd81d9b2a0b503285746d0ca26f06cb7c5) |  |
| weak.payable-agents.eth (pruned [0xa3e25c02...](https://sepolia.etherscan.io/tx/0xa3e25c023a265c80e67401c8549743e915471231abf2532944504ca97a4554c9)) | [0x6647b806E3b4921f19Aec6d8Ea7df089d11d4b2f](https://sepolia.etherscan.io/address/0x6647b806E3b4921f19Aec6d8Ea7df089d11d4b2f) |  | [0x81e5152f...](https://sepolia.etherscan.io/tx/0x81e5152f200e4af2f0b6c65b3bdadfcc22f2b2b21c4535b290c7767ee1252d85) | [0xad4942ad...](https://sepolia.etherscan.io/tx/0xad4942ad7960672c748ea34cc40488ed252f5115069494d594768ac19b77e1e8) |  |

### Payments made by the agent (ledger/payments.jsonl, hash-chained)

Every entry is hash-linked to the one before it. `pnpm ledger:audit` ([lib/ledger/audit.ts](lib/ledger/audit.ts)) checks each entry against its receipt and, the other way round, every `Paid` event and held request the account ever produced against the ledger: an edited, dropped or unrecorded payment fails it. Owner decisions taken in the web queue are recorded by `pnpm ledger:sync` from the account's own events.

| Kind | Payee | Amount | Status | Transaction |
|---|---|---|---|---|
| pay | maya.eth | 1 USDC | settled | [0x3abf962c...](https://sepolia.etherscan.io/tx/0x3abf962ccc708a311669796c4b8843e3658c77d319a6fba2a5289374eba1a349) |
| held-request | maya.eth | 30 USDC | held | [0x7e9ff115...](https://sepolia.etherscan.io/tx/0x7e9ff1153cfca183a865573ddc6af9032483f5e868caa399085e0ff1ebe3d23c) |
| held-approve | maya.eth | 30 USDC | approved | [0x3843a031...](https://sepolia.etherscan.io/tx/0x3843a031be2d32de07afe50d26f15d180ffb4ed7a5fdc338825d1e172f6edd0b) |
| pay | omar.eth | 1 USDC | settled | [0x8d53992b...](https://sepolia.etherscan.io/tx/0x8d53992b33c6279e903de41c7832e397f34dcb740218c6ddc1616b21a3197cfc) |
| held-request | maya.eth | 8 USDC | held | [0x41207219...](https://sepolia.etherscan.io/tx/0x4120721973efd5af3d942d000e85092cd4529e9dabe296a928cbcc0f6a396de0) |
| held-approve | maya.eth | 8 USDC | approved | [0x09f13e7c...](https://sepolia.etherscan.io/tx/0x09f13e7cbd7c0744f02b005c07f00ac21e92d2049dd1a90b9561ec5bc994dc01) |
| held-request | maya.eth | 10 USDC | held | [0xa99f1183...](https://sepolia.etherscan.io/tx/0xa99f11839c954895f133ad7a313012215f8fbad97f1db99d92ad9e5e3e40d4e2) |
| held-cancel | maya.eth | 10 USDC | cancelled | [0x1d975ba3...](https://sepolia.etherscan.io/tx/0x1d975ba398dd54396c8d597c26873ab89e5aa962607931594bbddcb4fbd15f93) |
| pay | maya.eth | 1 USDC | settled | [0x84898f37...](https://sepolia.etherscan.io/tx/0x84898f379f6542db5207fe927cadf0b971dd1b7d09310e278e131fd16e680339) |
| pay | maya.eth | 5 USDC | settled | [0x7a226def...](https://sepolia.etherscan.io/tx/0x7a226def19c6be4cb3923353d7c74b15ddf8ed982bebb0c46224c6f81c981ac1) |
| held-request | maya.eth | 6 USDC | held | [0x929582d2...](https://sepolia.etherscan.io/tx/0x929582d28476e822b930b7594a095a475501a097d71541fad91f4de76d0e66ed) |
| held-request | maya.eth | 7 USDC | held | [0x5cd0cad0...](https://sepolia.etherscan.io/tx/0x5cd0cad031248b579849120884aec41ab9408bbd5bf0d8c35b58db5933b65dc8) |
| held-approve | maya.eth | 6 USDC | approved | [0x38ea3190...](https://sepolia.etherscan.io/tx/0x38ea31905d4f5fdae4ffe5cab9789cafd1f081b6936d698e536bec8a987ee31b) |
| pay | maya.eth | 0.5 USDC | settled | [0xdb7c86ff...](https://sepolia.etherscan.io/tx/0xdb7c86ffad9fd6476f97242b960d68694293130c9c7d3c0750417b40043007a0) |
| pay | maya.eth | 0.5 USDC | settled | [0x8cff895e...](https://sepolia.etherscan.io/tx/0x8cff895e0edd97f5aff680b29b0b6cf6a76b17bf468bcaa3f12870abac8c5a61) |
| pay | maya.eth | 0.5 USDC | settled | [0x8a6eefb6...](https://sepolia.etherscan.io/tx/0x8a6eefb671e551241b7494a8182bb293a82b42edeacb9136fc9795f1f1893dd6) |
| pay | iris.payable-agents.eth | 0.5 USDC | settled | [0x064e2a66...](https://sepolia.etherscan.io/tx/0x064e2a66b5e7a71f2adf1fa9bbd5ca8256866a9f6b050394784a9a56bc33ea2a) |
| pay | theo.payable-agents.eth | 0.5 USDC | settled | [0x80032d32...](https://sepolia.etherscan.io/tx/0x80032d32d506c304f36d5a65f320270fe8c3577d846eb80a1609861ab5658a9f) |
| rejected | ghost.payable-agents.eth | 0.5 USDC | refused before any transaction | none sent |

## Setup

```bash
pnpm install
cp .env.example .env          # Sepolia keys for owner, broadcaster, agent, payee, payee agent
pnpm contracts:test           # PayRouter against a Sepolia fork
pnpm test                     # ENSIP-31 vectors, planner, ledger
pnpm blox:setup               # fund OWNER with ~0.02 Sepolia ETH first: mint the governed account, deploy PayRouter, whitelist, roles, swap ETH into USDC and fund
pnpm ens:register             # register the payee, malformed-demo and agent names on ENSv2
pnpm ens:publish              # publish the payee ENSIP-31 record
pnpm ens:publish --malformed  # publish a truncated record on the second name
pnpm ens:delegate             # Enhanced Access Control: payee agent may set payment-preference only
pnpm ens:agent                # ENSIP-26 agent records for the payer agent
pnpm ens:registry             # ENSIP-25: register payee agents in ERC-8004 and link their names both ways
pnpm ens:fleet                # spawn the payable-agents.eth subtree (ENSIP-26, ENSIP-25, ENSIP-28 per subname)
pnpm ens:prefs [--target N]   # the payee agent reconciles payment-preference with the live WETH balance
pnpm pay maya.eth 5          # pay from the command line
pnpm uniswap:quote maya.eth 5  # Uniswap Trading API quote for the same swap, next to the on-chain v4 quote
pnpm web:dev                  # payee page, record inspector, approvals
```

## MCP install (Claude Desktop)

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`, then ask Claude "pay maya.eth 5 USDC":

```json
{ "mcpServers": { "payable": { "command": "npx", "args": ["tsx", "/absolute/path/to/payable/mcp/stdio.ts"] } } }
```

Tools: `resolve_payment_preference`, `quote_payment`, `pay`, `list_held_payments` ([mcp/tools.ts#L42](https://github.com/Sakibimam/payable/blob/main/mcp/tools.ts#L42)). Details in [mcp/README.md](mcp/README.md).

## More

- [docs/DEMO.md](docs/DEMO.md): the demo script; the recorded video is [docs/media/payable-demo.mp4](docs/media/payable-demo.mp4).
- [FEEDBACK.md](FEEDBACK.md): developer feedback for Uniswap and Bloxchain from this build.
