#!/usr/bin/env bash
# Creates missing role keys in .env without printing them. Prints addresses only, for funding.
set -euo pipefail
cd "$(dirname "$0")/.."
touch .env
for v in PAYEE OWNER BROADCASTER AGENT PAYEE_AGENT; do
  if ! grep -q "^${v}_PRIVATE_KEY=0x" .env; then
    k=$(cast wallet new --json | jq -r '.[0].private_key')
    sed -i '' "/^${v}_PRIVATE_KEY=/d" .env
    echo "${v}_PRIVATE_KEY=$k" >> .env
  fi
  pk=$(grep "^${v}_PRIVATE_KEY=" .env | cut -d= -f2)
  echo "${v}: $(cast wallet address --private-key "$pk")"
done
