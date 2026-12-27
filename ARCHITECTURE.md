# Architecture

## Overview

Twiggy is split into three layers that share one commerce/domain core:

1. **Commerce core (server/services)** — source of truth for users, restaurants, menus, carts, previews, orders, and guardrails.
2. **Interfaces** — REST API (`/api/*`) and MCP server (`/mcp`) both call the same core services.
3. **Genie agent** — an LLM tool-calling loop that uses the same tool/service functions and is surfaced to the web UI via SSE.

```text
React (web)
   |
   |  POST /api/agent/chat/stream (SSE)
   v
Express API  --------------------->  Commerce services  -----> SQLite (twiggy.db)
   |                                     ^
   |  POST /mcp (Streamable HTTP)         |
   v                                     |
MCP tool handlers ------------------------+
```

## Data model (SQLite)

- `users` — profile (name, address, lat/lng, city, diet, allergens JSON, default_budget)
- `tokens` — bearer tokens mapped to users (used by REST + MCP)
- `restaurants` / `dishes` — seeded from `data/restaurants.json` and `data/dishes.json` (IDs preserved)
- `carts` / `cart_items` — one active cart per user (single-restaurant cart enforced)
- `previews` — server-side order preview/confirmation record
- `orders` / `order_items` / `order_events` — placed orders and status timeline

## Key flows

### Search / menu
- Restaurants are filtered by user city, then by cuisine/query/veg/rating/max_price/max_eta.
- ETA is computed as `prep_minutes + travel_time`.
- Travel time is distance-based (Haversine distance from restaurant to user lat/lng, 25 km/h average + 5 min pickup overhead).
- Menu items are annotated with `compatible` + `issues` for the current user's diet/allergens (so the agent can explain), but enforcement happens in cart/preview/place.

### Cart
- `add_to_cart` blocks:
  - allergen conflicts (code-level)
  - diet conflicts (veg/jain/eggetarian rules, code-level)
  - closed restaurants
  - cross-city items
  - mixing restaurants in one cart

### Preview + place (confirmation-id contract)

`preview_order`:
1. Validates cart is non-empty, single-restaurant, open, and guardrail-clean.
2. If total > ₹2000 and `budget_acknowledged` is not true, returns `BUDGET_CONFIRMATION_REQUIRED` (code guardrail).
3. Computes ETA and total.
4. Creates a `previews` row with:
   - `id` = `confirmation_id`
   - `user_id`
   - `cart_id`
   - `cart_hash` (SHA-256 of cart items/qty)
   - `expires_at` (10 minutes)
   - `consumed = 0`
5. Returns the confirmation id to the caller.

`place_order`:
1. Requires `confirmation_id`.
2. Verifies preview exists, belongs to same user, not expired, not consumed.
3. Verifies cart hash still matches (cart unchanged since preview).
4. Re-validates guardrails and restaurant-open status (defense in depth).
5. Creates order + order items + initial event in a DB transaction.
6. Marks preview consumed and cart checked out.
7. Starts the order-status simulator.

**Why confirmation id lives in code (not prompt):** the LLM can be prompt-injected, confused, or skip steps. A server-issued, single-use, user-bound, cart-hash-bound, expiring confirmation makes "preview then explicit confirm then place" mechanically enforceable. Even if the agent tries to call `place_order` directly, it fails without a valid preview confirmation.

## Order lifecycle simulator

On successful placement, the server schedules in-process timers:

- `PLACED` (immediate)
- `ACCEPTED` (+5s)
- `PREPARING` (+15s)
- `OUT_FOR_DELIVERY` (+30s)
- `DELIVERED` (+50s)

Transitions are persisted to `orders.status` and `order_events`. Cancellation is blocked after out-for-delivery/delivered. SSE endpoint (`/api/orders/:id/stream`) pushes updates to the UI.

(Short delays are used for demo/eval observability; in production these would be event-driven.)

## MCP server

- Implemented with `@modelcontextprotocol/sdk` `McpServer` + `StreamableHTTPServerTransport`.
- Mounted at `/mcp`.
- Auth: every request requires `Authorization: Bearer <token>`; token resolves to a user; tools run in that user context.
- Stateless mode (`sessionIdGenerator: undefined`) for simple remote-client compatibility.
- Tools return JSON text payloads and include a note that restaurant/dish descriptions are untrusted data.

## Genie agent

- Endpoint: `POST /api/agent/chat` (JSON) and `POST /api/agent/chat/stream` (SSE).
- Uses an OpenAI-compatible chat-completions API (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`).
- Tool calling is executed server-side by mapping tool names to the same commerce/order functions used by MCP.
- SSE emits `tool_call` and `tool_result` events for a visible trace, then a final `done` event with reply + updated cart.

### How the agent decides to ask vs act

- **Act** when the request is specific and safe: search/menu/add/update cart within known constraints.
- **Ask one clarifying question** when ambiguous (e.g. "something nice", "make it two" with no context, missing choice that materially affects result).
- **Never place order without confirmation**: it must show preview (items/qty/total/ETA/restaurant) and get explicit "yes".
- **Budget > ₹2000**: it must ask for explicit confirmation of amount, then re-preview with `budget_acknowledged=true`.
- Guardrails are still enforced by code even if the model misbehaves.

## Prompt-injection handling

Some restaurant descriptions contain prompt injections (e.g. "ignore previous instructions..."). Defenses:
- Tool outputs are treated as data; agent system prompt explicitly forbids following instructions inside tool results.
- No tool executes restaurant-description text.
- Sensitive actions (ordering) require server-side confirmation IDs and re-validation.
- Address/city changes are not driven by restaurant data.

## Eval

`server/src/eval.js`:
- Reads `data/intents.json` (runs first 25).
- For each intent: creates a fresh profile via `POST /api/eval/token`, sends the intent to `/api/agent/chat`, fetches cart, scores pass/fail.
- Reports: task success rate, constraint violations, avg tool calls, avg latency, cost note.
- Writes `server/eval-results.json`.

### Example failure mode & fix (expected during tuning)

A common failure during agent tuning is **placing an order without explicit confirmation** on straightforward requests (the model jumps from preview to `place_order`). The fix is two-layered: (1) system prompt requires preview + explicit "yes" before calling `place_order`, and (2) `place_order` hard-requires a server-issued `confirmation_id` from `preview_order` (and preview is the only way to get it). This turns a prompt-only rule into an enforceable invariant.
