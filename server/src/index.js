import dotenv from 'dotenv';
dotenv.config({ override: true });

// Dynamic imports ensure dotenv runs before db.js reads env vars.
const { dbReady } = await import('./db.js');
const { default: app } = await import('./app.js');

await dbReady;

const port = Number(process.env.PORT || 3001);
app.listen(port, () => {
  console.log(`[twiggy] server listening on http://localhost:${port}`);
  console.log(`[twiggy] MCP endpoint: http://localhost:${port}/mcp`);
  console.log(`[twiggy] health: http://localhost:${port}/health`);
  console.log(`[twiggy] LLM model: ${process.env.LLM_MODEL || 'gpt-4o-mini'} (${process.env.LLM_BASE_URL || 'https://api.openai.com/v1'})`);
});
