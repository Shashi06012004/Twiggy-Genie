import express from 'express';
import cors from 'cors';
import { initDb } from './db.js';
import { authRouter } from './routes/auth.js';
import { commerceRouter } from './routes/commerce.js';
import { mcpRouter } from './routes/mcp.js';
import { agentRouter } from './routes/agent.js';

export const dbReady = initDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const health = (_req, res) => res.json({ ok: true, service: 'twiggy', time: new Date().toISOString() });
app.get('/health', health);
// Aliases used by Vercel rewrites (/health -> /api/health, /mcp -> /api/mcp)
app.get('/api/health', health);

app.use('/api/auth', authRouter);
app.use('/api', commerceRouter); // includes /api/eval/token, /api/me, /api/restaurants, cart, orders
app.use('/api/agent', agentRouter);
app.use('/api/mcp', mcpRouter);
app.use('/mcp', mcpRouter);

// Basic error handler
app.use((err, _req, res, _next) => {
  console.error('[error]', err);
  res.status(err.status || 500).json({ ok: false, error: err.message || 'Internal error' });
});

export default app;
