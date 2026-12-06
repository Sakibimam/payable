#!/usr/bin/env bash
# Assembles a Vercel Build Output (v3) tree: the Vite app as static files, and server/relay.ts and
# server/mcp.ts and server/quote.ts bundled with esbuild into ESM functions served at /api/relay and /api/mcp.
set -euo pipefail
cd "$(dirname "$0")/../.."
O=.vercel/output
rm -rf "$O" && mkdir -p "$O/static"
cp -R web/dist/. "$O/static/"
[ -f docs/media/payable-demo.mp4 ] && cp docs/media/payable-demo.mp4 "$O/static/demo.mp4"
for f in relay mcp quote; do
  mkdir -p "$O/functions/api/$f.func"
  esbuild server/$f.ts --bundle --platform=node --format=esm --target=node22 \
    --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
    --outfile="$O/functions/api/$f.func/index.mjs" --log-level=warning
  cat > "$O/functions/api/$f.func/.vc-config.json" <<'JSON'
{ "runtime": "nodejs22.x", "handler": "index.mjs", "launcherType": "Nodejs", "shouldAddHelpers": true, "maxDuration": 60 }
JSON
done
echo '{ "version": 3 }' > "$O/config.json"
echo "vercel output: $O"
