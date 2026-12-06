// POST /api/mcp: the payer agent's public MCP endpoint (Streamable HTTP, stateless, JSON responses),
// published as agent-endpoint[mcp] on the agent's ENS name. Read tools only; pay runs in the local stdio server.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { sepoliaClient } from '../lib/agent/index'
import { registerTools } from '../mcp/tools'

const client = sepoliaClient()

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return res.status(405).setHeader('allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'POST only (stateless Streamable HTTP)' }, id: null })
  const server = new McpServer({ name: 'payable', version: '0.1.0' })
  registerTools(server, client, { pay: false })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { transport.close(); server.close() })
  await server.connect(transport)
  await transport.handleRequest(req, res, req.body)
}
