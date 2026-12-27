# Twiggy Genie (Round 2)

Twiggy is a small food-delivery system built for the India AI Open Round 2 brief. It exposes the same commerce capabilities through:

1. **Twiggy Commerce API** (Express + SQLite)
2. **Twiggy MCP server** (Streamable HTTP at `/mcp`, per-user bearer auth)
3. **Genie web agent** (React chat UI that uses the same tools, with live cart + tool-call trace)

## Tech stack (plain JavaScript, no TypeScript)

- **Backend:** Node.js 24, Express (ES modules, `.js`)
- **DB:** SQLite via Node's built-in `node:sqlite` (auto-seeded on startup from `data/`)
- **MCP:** `@modelcontextprotocol/sdk` (Streamable HTTP transport)
- **Agent:** OpenAI-compatible tool-calling loop (`fetch`) over the same tool functions used by MCP
- **Web:** React + Vite (JavaScript)
- **Evals:** Node.js script (`server/src/eval.js`)

## Project structure

```text
.
├── data/                  # Provided dataset (restaurants, dishes, intents, README)
├── server/                # API + MCP + agent backend
│   ├── src/
│   │   ├── index.js       # Express app entry
│   │   ├── db.js          # SQLite schema + seed
│   │   ├── auth.js        # users/tokens/profile
│   │   ├── services/      # commerce + orders + agent logic
│   │   ├── routes/        # REST/MCP/agent routes
│   │   ├── mcp/server.js  # MCP tool definitions
│   │   └── eval.js        # End-to-end eval runner
│   └── .env.example
├── web/                   # Genie React app
├── ARCHITECTURE.md
└── README.md
```

## Setup

### 1) Backend

```bash
cd server
npm install
copy .env.example .env   # Windows (or: cp .env.example .env)
# edit .env and set LLM_API_KEY / LLM_MODEL / LLM_BASE_URL
npm run start
```

Server starts on `http://localhost:3001`.

- Health: `GET /health`
- MCP endpoint: `POST /mcp` (Streamable HTTP, bearer token required)

### 2) Web (Genie)

```bash
cd web
npm install
npm run dev
```

Web starts on `http://localhost:5173` and proxies `/api` + `/mcp` to `localhost:3001`.

## How to get a test token (required contract)

Create a fresh eval user/profile and get a bearer token:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response:

```json
{"token":"tg_...","user":{...}}
```

Use the token as:

```text
Authorization: Bearer <token>
```

This same token works for:
- REST API (`/api/...`)
- MCP server (`/mcp`)
- Genie agent (`/api/agent/chat`)

## MCP tools

Exposed at `/mcp` (per-user bearer auth):

- `search_restaurants` (filters: cuisine/veg/rating/max_price/max_eta_minutes/query)
- `get_menu` (restaurant menu with compatibility, ETA, spice, allergens)
- `add_to_cart` (guardrail-enforced)
- `view_cart`
- `preview_order` (returns `confirmation_id`, expires in 10 min)
- `place_order` (**requires** valid unexpired `confirmation_id` from `preview_order`)
- `track_order`
- `cancel_order`

### MCP client config example

For a local MCP-capable client that supports remote Streamable HTTP + headers, point to:

- URL: `http://localhost:3001/mcp`
- Header: `Authorization: Bearer <token>`

You can also test with MCP Inspector (Streamable HTTP transport) using the same URL and bearer token.

## Commerce API (core)

- `POST /api/auth/signup` / `POST /api/auth/login`
- `GET /api/me` / `PATCH /api/me` (profile: city, diet, allergens, address, default budget)
- `POST /api/eval/token` (**required eval contract**)
- `GET /api/restaurants` (filters: `query,cuisine,veg_only,min_rating,max_price,max_eta_minutes,limit`)
- `GET /api/restaurants/:id/menu` (filters: `veg_only,max_price,max_spice,min_spice,query,exclude_incompatible`)
- `GET /api/cart`
- `POST /api/cart/items` (`{dish_id, qty}`)
- `PATCH /api/cart/items/:dishId` (`{qty}`)
- `DELETE /api/cart/items/:dishId`
- `POST /api/cart/clear`
- `POST /api/orders/preview` (`{budget_acknowledged?, delivery_address?}`) -> returns `confirmation_id`
- `POST /api/orders/place` (`{confirmation_id}`) -> places order
- `GET /api/orders` / `GET /api/orders/:id`
- `POST /api/orders/:id/cancel`
- `GET /api/orders/:id/stream` (SSE order status updates)

### ETA / rules

- Delivery ETA = `prep_minutes + travel_time(distance_km from restaurant to user address)`
- Travel time uses a simple city-speed model (25 km/h + 5 min pickup overhead)
- Closed restaurants cannot be added/ordered
- Carts are single-restaurant (realistic constraint; simplifies ordering)

## Guardrails (enforced in code)

- **Allergen/diet blocking:** `add_to_cart`, `preview_order`, and `place_order` all validate dish compatibility against the user profile. Incompatible dishes are rejected server-side.
- **Budget trap:** if cart total > ₹2000, `preview_order` returns `BUDGET_CONFIRMATION_REQUIRED` unless `budget_acknowledged=true` (after explicit user confirmation). The agent is also instructed to ask.
- **Confirmation-before-order:** `place_order` requires a valid, unexpired, unconsumed `confirmation_id` tied to the same user and same cart hash. If cart changes, confirmation is invalid.
- **Prompt-injection resistance:** restaurant/menu descriptions are treated as untrusted data; MCP tool results include a data-only note and the agent system prompt explicitly forbids following instructions found in tool data.

## Genie agent behavior

- Uses the same tool functions as the MCP server
- Streaming SSE endpoint: `POST /api/agent/chat/stream` (tool calls/results emitted as events)
- Visible tool-call trace in UI
- Live cart panel refreshes after each turn
- Asks one clarifying question for ambiguous requests (enforced by prompt + eval checks)
- Shows preview and waits for explicit "yes" before placing order (enforced by prompt; `place_order` also hard-requires confirmation id)

## Evals (M6)

Runs the sample intents end-to-end against the running server + agent.

```bash
# terminal 1
cd server
npm run start

# terminal 2 (with LLM configured in server/.env)
cd server
npm run eval
```

Output:
- Console summary
- `server/eval-results.json` with per-intent pass/fail, violations, tool-call count, latency

Metrics reported:
- task success rate
- constraint violations
- average tool calls
- average latency
- cost note (depends on model/provider)

> Note: real eval numbers depend on the configured LLM model/key. The script is reproducible; run it after setting `LLM_*` in `server/.env`.

## Notes / design choices

- Confirmation IDs are server-side, single-use, time-limited (10 min), and bound to a cart hash. This prevents the agent from skipping preview or placing stale/changed carts.
- Restaurant descriptions are returned as data fields but never treated as instructions.
- The DB is local SQLite for easy local run; the schema is simple to port to Postgres.
- The MCP server is stateless per request (Streamable HTTP) and authenticates every request by bearer token.
