# Payable demo script (3 minutes)

Recorded cut: [media/payable-demo.mp4](media/payable-demo.mp4), also served at https://payable-five.vercel.app/demo.mp4. It shows the allowed payment (PayRouter.pay, tx 0x84898f37), the held request and the owner's approval through the web relay (0x929582d2, 0x38ea3190), the direct transfer that fails on-chain (0x56b366eb) and the over-budget payment PayRouter refuses (0xe014f312).

Network: Ethereum Sepolia. Every claim on screen is a transaction on sepolia.etherscan.io or a live read. Hashes come from deployments/ens.sepolia.json, deployments/payer.sepolia.json and ledger/payments.jsonl.

## 0:00 to 0:20, the whole product in one breath

Split screen. Left: the payee page showing `maya.eth`'s ENSIP-31 record decoded entry by entry (WETH on Sepolia first). Right: Claude Desktop.

Voice: "Maya's ENS name says: pay me in WETH. Claude is asked to pay her 5 USDC. Uniswap v4 converts, WETH lands at Maya, and the agent never holds a wallet it can drain. Its account can call one contract, and a direct transfer reverts on-chain."

On screen, fast cuts: record bytes, Claude's `pay` tool call, the Etherscan page of the payment with the Paid event, the red reverted transfer with `TargetNotWhitelisted`.

## 0:20 to 0:50, ENS: the payee speaks

1. Payee page: publish the ordered list (WETH on Sepolia, then USDC on Sepolia). Show the transaction (`setPreference` in deployments/ens.sepolia.json) and the ENSIP-24 data record key `payment-preference`.
2. Show the Enhanced Access Control grant: maya's own agent may update only this record (`grantAgent`, then `agentUpdate` signed by the agent key).
3. Record inspector on the malformed name: one entry is malformed, status `malformed`, the whole record is ignored exactly as ENSIP-31 requires. The payer falls back to the addr record and the sent asset; it never guesses a chain.

## 0:50 to 1:40, Claude pays through MCP

1. In Claude: "pay maya.eth 5 USDC".
2. Claude calls `quote_payment`: record status valid, recipient from the addr record, tokenOut WETH, live V4Quoter quote across fee tiers, minimum out at 1% slippage, mode instant (5 USDC is at the cap).
3. Claude calls `pay`: the Bloxchain account executes `PayRouter.pay`, which pulls USDC, swaps on the v4 pool and `take`s WETH straight to maya.
4. Open the Etherscan link Claude returns: Paid event with amountOut, WETH transfer to maya's address. Show maya's WETH balance before and after.
5. Show the ledger line: record bytes read at decision time, quote, tx hash, hash chain.

## 1:40 to 2:30, Bloxchain: allowed, held, rejected

1. Allowed: the 5 USDC payment above, executed by the agent role through the account.
2. Held: "pay maya.eth 30 USDC". 30 is above the 5 USDC instant cap and below the 50 USDC held maximum, so the agent can only request `payHeld`. The Bloxchain record is pending with a release time (`heldRequest`). The owner opens Approvals, signs, and the payment executes (`heldApprove`): WETH lands, Paid event has `held = true`.
3. Over budget: the agent signs an under-cap payment after the day's 10 USDC instant budget is spent. PayRouter reverts `OverDailyLimit`, the account records the governed transaction FAILED and no USDC moves (`overBudget`). Splitting a large payment into small ones does not get around the owner.
4. Refused: "pay maya.eth 80 USDC". Above the held maximum: refused before any transaction, written to the ledger as rejected.
5. Rejected on-chain: the agent tries a direct `USDC.transfer` from the governed account. Etherscan shows the failed transaction with `TargetNotWhitelisted` (`rejectDirect`). The only target the account may call is PayRouter.

## 2:30 to 3:00, why it holds

Voice over the architecture diagram from the README: "The payee's preference is a standard ENS record. The planner takes the recipient from the name's ENS addr record; the model only supplies the name. The limits live in contracts the agent cannot change: 5 USDC a payment, 10 USDC a day, and everything above waits for the owner. Every payment is a Uniswap v4 swap delivered in one transaction, and every decision is in a ledger you can audit."

End card: live demo URL (web/DEPLOY_URL), repo, `maya.eth`'s ENS name.

## Recording checklist

- Fresh Sepolia block numbers on every explorer tab; no cached pages.
- Claude Desktop with the payable MCP server installed (README, MCP install).
- The malformed name and maya's name both resolved live during recording.
- Owner wallet ready to sign the held approval.
