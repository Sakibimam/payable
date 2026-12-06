// Lead-owned acceptance check. Spawns the MCP server over stdio like Claude Desktop does.
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { DEPLOYMENT_FILES, SEPOLIA, type EnsDeployment } from '../../lib/config.ts'

const fail = (m: string) => { console.error('mcp acceptance FAILED:', m); process.exit(1) }
const ens = JSON.parse(readFileSync(DEPLOYMENT_FILES.ens, 'utf8')) as EnsDeployment
const client = new Client({ name: 'acceptance', version: '1.0.0' })
await client.connect(new StdioClientTransport({ command: 'npx', args: ['tsx', 'mcp/stdio.ts'] }))
const names = (await client.listTools()).tools.map(t => t.name)
for (const n of ['resolve_payment_preference', 'quote_payment', 'pay', 'list_held_payments']) if (!names.includes(n)) fail('missing tool ' + n)
const res = await client.callTool({ name: 'quote_payment', arguments: { name: ens.payeeName, amount: '1', token: 'USDC' } })
const text = JSON.stringify(res.content).toLowerCase()
if (res.isError || !text.includes(SEPOLIA.tokens.WETH.address.toLowerCase()) || !text.includes(ens.payeeAddress.toLowerCase())) fail('quote_payment did not return the WETH route to the payee')
await client.close()
console.log('mcp acceptance ok:', names.join(','))
