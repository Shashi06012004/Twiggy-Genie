import { Router } from 'express';
import { requireAuth } from './auth.js';
import { runAgentTurn } from '../services/agent.js';
import { viewCart } from '../services/commerce.js';

export const agentRouter = Router();

// Non-streaming chat (useful for evals)
agentRouter.post('/chat', requireAuth, async (req, res) => {
  try {
    const messages = (req.body?.messages || []);
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ ok: false, error: 'messages[] is required' });
    }
    // keep only user/assistant/tool messages
    const cleaned = messages
      .filter((m) => m && typeof m.role === 'string')
      .map((m) => ({ role: m.role, content: m.content ?? '', tool_call_id: m.tool_call_id, name: m.name, tool_calls: m.tool_calls }));

    const result = await runAgentTurn({ user: req.user, messages: cleaned });
    const cart = await viewCart(req.user);
    res.json({ ok: true, reply: result.reply, messages: result.messages, toolCalls: result.toolCalls, cart });
  } catch (e) {
    console.error('[agent/chat]', e);
    res.status(500).json({ ok: false, error: e.message || 'Agent error' });
  }
});

// Streaming chat via SSE (tool calls visible in real time)
agentRouter.post('/chat/stream', requireAuth, async (req, res) => {
  const messages = (req.body?.messages || []);
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ ok: false, error: 'messages[] is required' });
  }
  const cleaned = messages
    .filter((m) => m && typeof m.role === 'string')
    .map((m) => ({ role: m.role, content: m.content ?? '', tool_call_id: m.tool_call_id, name: m.name, tool_calls: m.tool_calls }));

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });

  const send = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    send('status', { message: 'thinking' });
    const result = await runAgentTurn({
      user: req.user,
      messages: cleaned,
      onEvent: (ev) => send(ev.type || 'event', ev),
    });
    const cart = await viewCart(req.user);
    send('done', { ok: true, reply: result.reply, messages: result.messages, toolCalls: result.toolCalls, cart });
  } catch (e) {
    console.error('[agent/stream]', e);
    send('error', { ok: false, error: e.message || 'Agent error' });
  } finally {
    res.end();
  }
});
