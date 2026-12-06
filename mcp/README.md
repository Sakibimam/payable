# Payable MCP server

Gives Claude (or any MCP client) four tools that pay ENS names the way the name asks to be paid:

| tool | does |
|---|---|
| `resolve_payment_preference {name}` | reads the ENSIP-31 `payment-preference` data record and the addr record live from Sepolia ENSv2 |
| `quote_payment {name, amount, token}` | plans the payment: recipient, tokenOut, live Uniswap v4 quote, minimum out, instant / held / refused |
| `pay {name, amount, token}` | pays from the Bloxchain governed account through PayRouter, returns the ledger entry and an Etherscan link |
| `list_held_payments {}` | lists payments waiting in the Bloxchain time lock for the owner |

Run it: `pnpm mcp` (stdio). Keys come from the repo's `.env`.

## Public endpoint

The read tools (`resolve_payment_preference`, `quote_payment`, `list_held_payments`) are served over Streamable HTTP at `https://payable-five.vercel.app/api/mcp` (stateless, JSON responses), published as `agent-endpoint[mcp]` on the agent's ENS name. `pay` stays in the stdio server, next to the agent key.

## Claude Desktop

Add to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "payable": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/payable/mcp/stdio.ts"]
    }
  }
}
```

Then ask: "pay maya.eth 1 USDC". maya.eth publishes "WETH on Sepolia, then USDC on Sepolia", so the payment lands as WETH. Held payments are approved by the owner with `pnpm pay approve <bloxTxId>`.
