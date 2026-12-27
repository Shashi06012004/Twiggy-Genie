import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer } from '../mcp/server.js';
import { getUserByToken } from '../auth.js';

export const mcpRouter = Router();

// Auth middleware for MCP
mcpRouter.use((req, res, next) => {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : (req.query.token) || null;
  if (!token) {
    return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Missing bearer token. Use Authorization: Bearer <token>.' }, id: null });
  }
  const user = getUserByToken(token);
  if (!user) {
    return res.status(401).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Invalid bearer token.' }, id: null });
  }
  req.user = user;
  next();
});

// Stateless Streamable HTTP handler: new server+transport per request.
async function handleMcp(req, res) {
  const server = createMcpServer(req.user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // stateless
  });

  res.on('close', () => {
    try { transport.close(); } catch {}
    try { server.close(); } catch {}
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

mcpRouter.post('/', async (req, res) => {
  try {
    await handleMcp(req, res);
  } catch (e) {
    console.error('[mcp] POST error', e);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: e.message || 'Internal error' }, id: null });
    }
  }
});

mcpRouter.get('/', async (req, res) => {
  // Stateless mode doesn't support standalone SSE streams; return method not allowed in a friendly way.
  res.status(405).json({ ok: false, error: 'GET not supported in stateless mode. Use POST /mcp for MCP Streamable HTTP requests.' });
});

mcpRouter.delete('/', async (_req, res) => {
  res.status(405).json({ ok: false, error: 'DELETE not supported in stateless mode.' });
});
