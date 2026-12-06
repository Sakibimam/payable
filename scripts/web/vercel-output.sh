#!/usr/bin/env bash
# Assembles a Vercel Build Output (v3) tree: the Vite app as static files and server/relay.ts bundled
# with esbuild into one ESM function served at /api/relay.
set -euo pipefail
cd "$(dirname "$0")/../.."
O=.vercel/output
rm -rf "$O" && mkdir -p "$O/static" "$O/functions/api/relay.func"
cp -R web/dist/. "$O/static/"
[ -f docs/media/payable-demo.mp4 ] && cp docs/media/payable-demo.mp4 "$O/static/demo.mp4"
esbuild server/relay.ts --bundle --platform=node --format=esm --target=node22 \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" \
  --outfile="$O/functions/api/relay.func/index.mjs" --log-level=warning
cat > "$O/functions/api/relay.func/.vc-config.json" <<'JSON'
{ "runtime": "nodejs22.x", "handler": "index.mjs", "launcherType": "Nodejs", "shouldAddHelpers": true, "maxDuration": 60 }
JSON
echo '{ "version": 3 }' > "$O/config.json"
echo "vercel output: $O"
