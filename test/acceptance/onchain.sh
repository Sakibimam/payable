#!/usr/bin/env bash
source "$(dirname "$0")/lib.sh"
F=deployments/payer.sepolia.json
forge test --root contracts
pnpm -s vitest run test/onchain
A=$(jq -r .account $F); R=$(jq -r .payRouter $F)
[ "$(lc "$(cast call "$R" 'account()(address)' --rpc-url "$RPC")")" = "$(lc "$A")" ] || { echo "PayRouter.account() != deployed account"; exit 1; }
[ "$(lc "$(cast call "$R" 'tokenIn()(address)' --rpc-url "$RPC")")" = "0x1c7d4b196cb0c7b01d743fbc6116a902379c7238" ] || { echo "tokenIn is not Sepolia USDC"; exit 1; }
[ "$(cast call "$R" 'cap()(uint256)' --rpc-url "$RPC" | cut -d' ' -f1)" = "$(jq -r .cap $F)" ] || { echo "cap mismatch"; exit 1; }
[ "$(cast code "$A" --rpc-url "$RPC" | wc -c)" -gt 10 ] || { echo "no account code"; exit 1; }
for k in mint deployPayRouter whitelist fund heldRequest heldApprove; do
  h=$(jq -r ".txs.$k.hash" $F); [ "$(status "$h")" = "0x1" ] || { echo "tx $k not successful"; exit 1; }
done
[ "$(status "$(jq -r .txs.rejectDirect.hash $F)")" = "0x0" ] || { echo "rejectDirect did not revert on-chain"; exit 1; }
[ "$(paid_logs "$(jq -r .txs.heldApprove.hash $F)" "$R")" = "1" ] || { echo "heldApprove emitted no Paid event"; exit 1; }
echo "onchain acceptance ok: account $A router $R"
