// Payable MCP server (stdio). Claude Desktop launches it; stdout carries the protocol only.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

console.log = console.error // any library logging must not corrupt the JSON-RPC stream
process.chdir(join(import.meta.dirname, '..'))
if (existsSync('.env')) process.loadEnvFile('.env')

const { sepoliaClient } = await import('../lib/agent/index')
const { registerTools } = await import('./tools')

const server = new McpServer({ name: 'payable', version: '0.1.0' })
registerTools(server, sepoliaClient(), { pay: true })
await server.connect(new StdioServerTransport())
