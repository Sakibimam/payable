#!/usr/bin/env bash
# Prints every role address and its native balance on each chain the project uses. Addresses only, no keys.
set -euo pipefail
cd "$(dirname "$0")/../.."
export FOUNDRY_DISABLE_NIGHTLY_WARNING=1
chains="sepolia=https://ethereum-sepolia-rpc.publicnode.com"
for v in $(grep -oE '^[A-Z_]+_PRIVATE_KEY=0x' .env | cut -d_ -f1- | sed 's/_PRIVATE_KEY=0x//'); do
  addr=$(cast wallet address --private-key "$(grep "^${v}_PRIVATE_KEY=" .env | cut -d= -f2)")
  line="$v $addr"
  for c in $chains; do line="$line ${c%%=*}=$(cast balance --ether "$addr" --rpc-url "${c#*=}")"; done
  echo "$line"
done
