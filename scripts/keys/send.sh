#!/usr/bin/env bash
# Sends native value from a role wallet: send.sh FROM_ROLE TO_ADDRESS AMOUNT RPC_URL [FUNCTION_SIG]. Reads the key from .env, never prints it.
# Robinhood testnet top-up: send.sh PAYEE 0xF2939afA86F6f933A3CE17fCAB007907B6b0B7a4 0.1ether $SEPOLIA_RPC_URL "depositEth()" (Sepolia Delayed Inbox, credits the same address on 46630).
set -euo pipefail
cd "$(dirname "$0")/../.."
pk=$(grep "^$1_PRIVATE_KEY=" .env | cut -d= -f2)
[ -n "$pk" ] || { echo "no $1_PRIVATE_KEY in .env" >&2; exit 1; }
FOUNDRY_DISABLE_NIGHTLY_WARNING=1 cast send --rpc-url "$4" --private-key "$pk" "$2" ${5:+"$5"} --value "$3" --json | jq -c '{status,transactionHash,blockNumber,gasUsed}'
