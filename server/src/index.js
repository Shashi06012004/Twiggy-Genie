import dotenv from 'dotenv';
dotenv.config({ override: true });
import express from 'express';
import cors from 'cors';
import { initDb } from './db.js';
import { authRouter } from './routes/auth.js';
import { commerceRouter } from './routes/commerce.js';
import { mcpRouter } from './routes/mcp.js';
import { agentRouter } from './routes/agent.js';

initDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => res.json({ ok: true, service: 'twiggy', time: new Date().toISOString() }));

app.use('/api/auth', authRouter);
app.use('/api', commerceRouter); // includes /api/eval/token, /api/me, /api/restaurants, cart, orders
app.use('/api/agent', agentRouter);
app.use('/mcp', mcpRouter);

// Basic error handler
app.use((err, _req, res, _next) => {
  console.error('[error]', err);
  res.status(err.status || 500).json({ ok: false, error: err.message || 'Internal error' });
});

const port = Number(process.env.PORT || 3001);
app.listen(port, () => {
  console.log(`[twiggy] server listening on http://localhost:${port}`);
  console.log(`[twiggy] MCP endpoint: http://localhost:${port}/mcp`);
  console.log(`[twiggy] health: http://localhost:${port}/health`);
  console.log(`[twiggy] LLM model: ${process.env.LLM_MODEL || 'gpt-4o-mini'} (${process.env.LLM_BASE_URL || 'https://api.openai.com/v1'})`);
});
