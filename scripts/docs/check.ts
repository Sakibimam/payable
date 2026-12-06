// Strict docs gate: test/acceptance/docs.sh passes vacuously while deployments/*.json or web/DEPLOY_URL
// are missing (jq and tr fail silently). This requires them, regenerates README.md (which polls every
// linked tx to a receipt), then runs the acceptance script.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { execSync } from 'node:child_process'

const root = new URL('../..', import.meta.url).pathname
// docs.sh's em dash check uses grep -P, which BSD grep (macOS) rejects, so it never fires there.
const pub = ['README.md', 'FEEDBACK.md', ...readdirSync(root + 'docs').filter(f => f.endsWith('.md')).map(f => 'docs/' + f)]
const dash = pub.flatMap(f => readFileSync(root + f, 'utf8').split('\n').map((l, i) => [f + ':' + (i + 1), l] as const))
  .filter(([, l]) => l.includes('\u2014') || l.includes(' -- '))
if (dash.length) { console.error('docs:check: em dash or " -- " at ' + dash.map(d => d[0]).join(', ')); process.exit(1) }
const need = ['deployments/payer.sepolia.json', 'deployments/ens.sepolia.json', 'web/DEPLOY_URL']
const missing = need.filter(f => !existsSync(root + f) || !readFileSync(root + f, 'utf8').trim())
if (missing.length) { console.error('docs:check: missing ' + missing.join(', ')); process.exit(1) }
const run = (c: string) => execSync(c, { cwd: root, stdio: 'inherit' })
run('npx tsx scripts/docs/readme.ts')
const readme = readFileSync(root + 'README.md', 'utf8')
for (const f of need.slice(0, 2)) for (const t of Object.values(JSON.parse(readFileSync(root + f, 'utf8')).txs ?? {}) as { hash: string }[])
  if (!readme.includes('sepolia.etherscan.io/tx/' + t.hash)) { console.error('README missing ' + t.hash); process.exit(1) }
run('bash test/acceptance/docs.sh')
