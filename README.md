# Payable

**Get paid the way your ENS name says.** A payee publishes an ENSIP-31 payment preference on their ENS name. An AI agent told "pay maya.eth 5 USDC" reads it, converts on Uniswap v4, and delivers the asset the payee asked for, from a Bloxchain governed account that can call exactly one contract.

Everything runs on Ethereum Sepolia: ENSv2 resolvers, the Uniswap v4 PoolManager, the official Bloxchain BasicFactory. Every step below links its transaction.

## What it does

1. **The payee speaks once.** The payee publishes an ordered list of ERC-7930 assets (WETH on Sepolia, then USDC on Sepolia) as the ENSIP-24 data record `payment-preference`, and can delegate that single record to their own agent with ENSv2 Enhanced Access Control.
2. **The payer agent obeys it.** Claude calls the Payable MCP tool. The planner resolves the record spec-exactly, quotes Uniswap v4 live, and pays through PayRouter, which swaps USDC into the asset the payee chose and `take`s it straight to the payee in one transaction.
3. **The account governs the agent.** The agent holds a Bloxchain role, not a wallet. Up to 5 USDC it pays at once. Up to 50 USDC the payment waits in the Bloxchain time lock until the owner approves or cancels. Anything else, including a direct token transfer, reverts on-chain.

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
                                     │ time lock                │  anything else: TargetNotWhitelisted
                                     └────────────┬─────────────┘
                                     ┌────────────▼─────────────┐
                                     │ PayRouter                │  cap, heldMax, recipient, minAmountOut
                                     └────────────┬─────────────┘
                                     ┌────────────▼─────────────┐
                                     │ Uniswap v4 PoolManager   │  unlock, swap, settle, take(payee)
                                     └──────────────────────────┘
```

## Decision model

Every payment request ends in exactly one outcome, decided from on-chain reads pinned to one block:

| Condition | Outcome |
|---|---|
| Record valid | Entries are tried **in the order the payee published**; the first entry on Sepolia with a live Uniswap v4 route is paid ([lib/agent/index.ts#L53](lib/agent/index.ts#L53)) |
| Record malformed or empty | ENSIP-31 ignores the whole record: the payer pays the sent asset (USDC) to the addr record, never a guessed chain ([lib/agent/index.ts#L62](lib/agent/index.ts#L62), parser [lib/ensip31.ts#L70](lib/ensip31.ts#L70)) |
| Amount up to 5 USDC (cap) | **Pay** at once through `PayRouter.pay`, cap checked on-chain ([contracts/src/PayRouter.sol#L70](contracts/src/PayRouter.sol#L70)) |
| Above 5, up to 50 USDC (heldMax) | **Hold**: the agent can only request `payHeld` through the Bloxchain time lock; the owner approves or cancels ([contracts/src/PayRouter.sol#L75](contracts/src/PayRouter.sol#L75)) |
| Above 50 USDC | **Refuse** before any transaction, recorded in the ledger ([lib/agent/index.ts#L30](lib/agent/index.ts#L30)) |
| Any call other than PayRouter | **Revert** on-chain: the account whitelists only `pay` and `payHeld` on PayRouter |

Price protection: `minAmountOut` is the live V4Quoter quote minus 1%, enforced in PayRouter. Pools are discovered live by quoting every standard fee tier (100/1, 500/10, 3000/60, 10000/200, hookless). A payment counts as done only when the receipt succeeds, exactly one matching `Paid` event is emitted and the payee balance rose by at least `minAmountOut` ([lib/agent/execute.ts#L32](lib/agent/execute.ts#L32)). Limits live in `lib/config.ts` and are immutable in the deployed PayRouter.

## Where each sponsor is load-bearing

**Uniswap v4** (the conversion is the payment):
- PayRouter enters the PoolManager with `unlock` [contracts/src/PayRouter.sol#L87](contracts/src/PayRouter.sol#L87), swaps in the callback [contracts/src/PayRouter.sol#L107](contracts/src/PayRouter.sol#L107), settles the USDC [contracts/src/PayRouter.sol#L123](contracts/src/PayRouter.sol#L123) and `take`s the output straight to the payee [contracts/src/PayRouter.sol#L124](contracts/src/PayRouter.sol#L124).
- USDC the swap does not consume at the price limit goes back to the account [contracts/src/PayRouter.sol#L89](contracts/src/PayRouter.sol#L89); the `Paid` event is the receipt [contracts/src/PayRouter.sol#L92](contracts/src/PayRouter.sol#L92).
- Live quotes from the V4Quoter [lib/agent/route.ts#L7](lib/agent/route.ts#L7) across fee tiers [lib/agent/route.ts#L32](lib/agent/route.ts#L32).

**Bloxchain** (the agent is governed, not trusted):
- PayRouter only answers the governed account [contracts/src/PayRouter.sol#L65](contracts/src/PayRouter.sol#L65); `pay` [contracts/src/PayRouter.sol#L69](contracts/src/PayRouter.sol#L69) and `payHeld` [contracts/src/PayRouter.sol#L74](contracts/src/PayRouter.sol#L74).
- Agent payments go through Bloxchain meta-transactions under the agent role [lib/blox/ops.ts#L137](lib/blox/ops.ts#L137); held payments enter the time lock with `executeWithTimeLock` [lib/blox/ops.ts#L192](lib/blox/ops.ts#L192) and the owner decides with [lib/blox/governance.ts#L26](lib/blox/governance.ts#L26).
- The target whitelist of the account is set in one guard-config batch [lib/blox/governance.ts#L142](lib/blox/governance.ts#L142).

**ENS** (the payee decides, the name is the source of truth):
- ENSIP-31 / ERC-7930 parser with whole-record rejection [lib/ensip31.ts#L70](lib/ensip31.ts#L70); resolution through the ENSv2 UniversalResolver [lib/ens/index.ts#L47](lib/ens/index.ts#L47), [lib/ens/index.ts#L72](lib/ens/index.ts#L72).
- Publishing the ENSIP-24 data record [lib/ens/write.ts#L45](lib/ens/write.ts#L45), the Enhanced Access Control grant scoped to `payment-preference` [lib/ens/write.ts#L72](lib/ens/write.ts#L72), ENSIP-26 agent records [lib/ens/write.ts#L88](lib/ens/write.ts#L88).

## On-chain evidence (Sepolia)

### ENS

Payee **maya.eth** [0x1dE48031cB46A482850d6ECEa5C1997Bb4E0009C](https://sepolia.etherscan.io/address/0x1dE48031cB46A482850d6ECEa5C1997Bb4E0009C) with resolver [0x1Fd3AC7D8e8a2357B673B20491C9a9f92baDf024](https://sepolia.etherscan.io/address/0x1Fd3AC7D8e8a2357B673B20491C9a9f92baDf024); payee agent [0x10e69E8Bb9f14f5C1Dd05b0A66cDE9e1d63a8BF4](https://sepolia.etherscan.io/address/0x10e69E8Bb9f14f5C1Dd05b0A66cDE9e1d63a8BF4).

| Step | Transaction | Block |
|---|---|---|
| Payee resolver deployed (ENSv2 PermissionedResolver, ENSIP-24 data records) | [0x2baae40a...](https://sepolia.etherscan.io/tx/0x2baae40a03e150b035bb956614f7e8a9f33437055862c96f08c8e8a3c95caa0a) | 12280388 |
| Payee name registered on ENSv2 | [0x53af53d5...](https://sepolia.etherscan.io/tx/0x53af53d593b065ebf95fc4bf16871d4250fd8a7a3c7fe8226188fc3794d4b937) | 12280398 |
| Payee addr record set | [0x092508b7...](https://sepolia.etherscan.io/tx/0x092508b706b51ef4e46414b5b9d311a414c3f6a9153745c359835fa5454fa794) | 12280399 |

## Setup

```bash
pnpm install
cp .env.example .env          # Sepolia keys for owner, broadcaster, agent, payee, payee agent
pnpm contracts:test           # PayRouter against a Sepolia fork
pnpm test                     # ENSIP-31 vectors, planner, ledger
pnpm blox:setup               # mint the governed account, deploy PayRouter, whitelist, roles, fund
pnpm ens:publish              # publish the payee record
pnpm pay maya.eth 5          # pay from the command line
pnpm web:dev                  # payee page, record inspector, approvals
```

## MCP install (Claude Desktop)

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`, then ask Claude "pay maya.eth 5 USDC":

```json
{ "mcpServers": { "payable": { "command": "npx", "args": ["tsx", "/absolute/path/to/payable/mcp/stdio.ts"] } } }
```

Tools: `resolve_payment_preference`, `quote_payment`, `pay`, `list_held_payments` ([mcp/stdio.ts#L40](mcp/stdio.ts#L40)). Details in [mcp/README.md](mcp/README.md).

## More

- [docs/DEMO.md](docs/DEMO.md): the demo script.
- [FEEDBACK.md](FEEDBACK.md): developer feedback for Uniswap and Bloxchain from this build.
