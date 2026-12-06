#!/usr/bin/env bash
# Lead-owned acceptance check. Modules make it pass; they do not edit it.
set -euo pipefail
cd "$(dirname "$0")/../.."
export FOUNDRY_DISABLE_NIGHTLY_WARNING=1
RPC=${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}
lc() { tr 'A-F' 'a-f' <<<"$1"; }
status() { cast receipt "$1" --json --rpc-url "$RPC" | jq -r .status; }
PAID_TOPIC=$(cast keccak 'Paid(bytes32,address,address,uint256,uint256,bool)')
# count of Paid logs emitted by router $2 in tx $1
paid_logs() { cast receipt "$1" --json --rpc-url "$RPC" | jq --arg r "$(lc "$2")" --arg t "$PAID_TOPIC" '[.logs[]|select((.address|ascii_downcase)==$r and .topics[0]==$t)]|length'; }
