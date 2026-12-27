# Twiggy Genie — Architecture

## System Overview

Twiggy Genie is a single-deployment Next.js 15 (App Router + TypeScript) application backed by Neon Postgres, exposing three interfaces over one shared business-logic layer (`src/lib/services/`):

```text
  [Genie Web UI (/)]         [External MCP Client]         [Eval / REST Client]
          |                            |                             |
          v                            v                             v
   POST /api/chat               POST/GET/DELETE /mcp          /api/restaurants, /cart,
  (Vercel AI SDK)             (MCP Streamable HTTP)           /orders, /eval/token
          |                            |                             |
          +----------------------------+-----------------------------+
                                       |
                                       v
                        src/lib/services/ (Shared Core)
             +-------------------------+-------------------------+
             | auth.ts | catalog.ts | cart.ts | orders.ts | guardrails.ts |
             +-------------------------+-------------------------+
                                       |
                                       v
                                 Neon Postgres
```

## Data Model (Neon Postgres)

- **`users`**: Profile (`city`, `address_text`, `lat`, `lng`, `diet`, `allergens`, `default_budget`, `is_eval`). Registered users store scrypt password hashes; eval users created via `POST /api/eval/token` receive deterministic city-center coordinates.
- **`api_tokens`**: SHA-256 hashed Bearer tokens (`twg_...`) with 60-day expiry (valid past 31 Jan).
- **`restaurants`** (`R001`–`R120`) & **`dishes`** (`D0001`–`D3000`): Seeded directly from `twiggy_genie_v1` preserving all original IDs.
- **`carts`** & **`cart_items`**: Strict per-user isolation (`carts.user_id` unique) and single-restaurant cart enforcement.
- **`order_confirmations`**: Server-side confirmation state (`id`, `user_id`, `cart_hash`, `total_amount`, `requires_second_confirmation`, `confirm_count`, `used_at`, `expires_at`).
- **`orders`**: Placed orders with `items_json`, `delivery_address`, `eta_minutes`, `cancelled_at`, and `confirmation_id`.
- **`chat_sessions`** & **`chat_messages`**: Server-side conversation history and `pending_step` (`none` | `awaiting_confirm_1` | `awaiting_confirm_2`), so confirmation state never trusts client-sent history.

## Key Design Decisions & Trade-offs

1. **Code-Level Guardrails in `lib/services/`**:
   - **Diet & Allergens**: Checked at `add_to_cart`, `preview_order`, and `place_order` inside `src/lib/services/guardrails.ts`. Even if an LLM ignores its prompt, `lib/services` rejects unsafe operations with `DIET_VIOLATION` or `ALLERGEN_VIOLATION`.
   - **Prompt Injection Defense**: `src/lib/services/catalog.ts` never selects or returns `restaurants.description` to MCP or chat tools, neutralizing all 8 prompt injections in the dataset at the data boundary.
   - **Single-Use, Cart-Bound `confirmation_id`**: `preview_order` hashes `(restaurant_id, sorted items, total_amount)` into `cart_hash` and issues a 10-minute `conf_...` ID. `place_order` locks the row (`SELECT ... FOR UPDATE`), verifies ownership, expiry, `used_at IS NULL`, and `cart_hash`, then marks `used_at = NOW()` atomically.
   - **> ₹2,000 Double Confirmation**: `order_confirmations.requires_second_confirmation` is set server-side when `total_amount > 2000`. The first `place_order` attempt records `confirm_count = 1` and returns `SECOND_CONFIRMATION_REQUIRED` (`409`). In the Genie chat UI, `chat_sessions.pending_step` enforces two separate user `"yes"` turns in Postgres. *Trade-off for external MCP clients*: because MCP is restricted to the 8 exact tools, an unattended MCP client that auto-retries `place_order` without prompting the user could satisfy the second call; the Genie web app closes this gap via DB turn-state gating.

2. **Stateless Serverless Compatibility (Vercel)**:
   - **Order Lifecycle**: Computed deterministically from `orders.created_at` and `cancelled_at` (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`) with zero background timers. `cancel_order` is permitted only during `PLACED` or `ACCEPTED`.
   - **IST Open Hours**: `isWithinOpenHoursIST()` evaluates `open_hours` in `Asia/Kolkata`, including overnight wraparound windows like `18:00-02:00`.
   - **Stateless MCP**: `/mcp` uses `WebStandardStreamableHTTPServerTransport` with `sessionIdGenerator: undefined` and `enableJsonResponse: true` so every serverless invocation works without sticky sessions.
