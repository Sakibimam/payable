#!/usr/bin/env bash
source "$(dirname "$0")/lib.sh"
for f in README.md docs/DEMO.md FEEDBACK.md; do [ -s "$f" ] || { echo "missing $f"; exit 1; }; done
grep -q '^## Uniswap' FEEDBACK.md && grep -q '^## Bloxchain' FEEDBACK.md || { echo "FEEDBACK.md needs ## Uniswap and ## Bloxchain sections"; exit 1; }
if grep -nP '\x{2014}| -- ' README.md docs/*.md FEEDBACK.md; then echo "em dash or ' -- ' found"; exit 1; fi
for h in $(jq -r '.txs[].hash' deployments/payer.sepolia.json deployments/ens.sepolia.json); do
  grep -q "sepolia.etherscan.io/tx/$h" README.md || { echo "README missing explorer link for $h"; exit 1; }
done
grep -qE 'contracts/src/PayRouter\.sol#L[0-9]+' README.md || { echo "README must point at PayRouter.sol lines"; exit 1; }
grep -q "$(tr -d '[:space:]' < web/DEPLOY_URL)" README.md || { echo "README missing live demo URL"; exit 1; }
backstage gate --fail-on HIGH README.md docs FEEDBACK.md
gtm check payable
echo "docs acceptance ok"
