#!/usr/bin/env bash
source "$(dirname "$0")/lib.sh"
pnpm -s web:build
U=$(tr -d '[:space:]' < web/DEPLOY_URL)
case "$U" in https://*) ;; *) echo "web/DEPLOY_URL is not an https URL"; exit 1;; esac
html=$(curl -sfL "$U")
grep -q 'id="root"' <<<"$html" || { echo "deployed page has no app root"; exit 1; }
R=$(jq -r .payRouter deployments/payer.sepolia.json | cut -c3-)
found=0
for js in $(grep -oE '/?assets/[^"]+\.js' <<<"$html"); do curl -sfL "$U/${js#/}" | grep -qi "$R" && found=1; done
[ $found = 1 ] || { echo "deployed bundle does not reference the live PayRouter"; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$U/api/relay" -H 'content-type: application/json' -d '{}')
[ "$code" = 400 ] || { echo "api/relay should reject an empty body with 400, got $code"; exit 1; }
W=0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14
q=$(curl -sf "$U/api/quote?tokenOut=$W&amount=5000000") || { echo "api/quote failed"; exit 1; }
jq -e '.requestId and .routing and (.amountOut|tonumber > 0)' <<<"$q" >/dev/null || { echo "api/quote carries no routed output: $q"; exit 1; }
[ "$(curl -s -o /dev/null -w '%{http_code}' "$U/api/quote?tokenOut=nope&amount=1")" = 400 ] || { echo "api/quote should reject a bad token with 400"; exit 1; }
echo "web acceptance ok: $U"
