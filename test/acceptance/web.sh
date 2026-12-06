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
echo "web acceptance ok: $U"
