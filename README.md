# Twiggy Genie

MCP-powered food ordering platform for India AI Open (Round 2), built with **Next.js 15 (App Router + TypeScript)**, **Neon Postgres**, **Model Context Protocol SDK (Streamable HTTP)**, and **Vercel AI SDK** (`gemini-3.5-flash-lite`).

- **Live Deployment:** https://twiggy-genie-lovat-tau.vercel.app
- **MCP Endpoint:** `https://twiggy-genie-lovat-tau.vercel.app/mcp`
- **Health Check:** `https://twiggy-genie-lovat-tau.vercel.app/api/health?counts=1`

---

## Feature Status

| Requirement | Status | Details |
| :--- | :--- | :--- |
| **M1 — Auth & Profile** | Done | Signup, login, logout, profile update (`city`, `address_text`, `diet`, `allergens`, `default_budget`), per-user cart/order isolation |
| **M2 — Commerce API** | Done | 120 restaurants & 3,000 dishes seeded with original IDs (`R001`–`R120`, `D0001`–`D3000`); filters, IST open-hours (`18:00-02:00` wraparound), Haversine ETA, timestamp-driven order lifecycle (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) |
| **M3 — Remote MCP Server** | Done | Stateless Streamable HTTP at `/mcp`, Bearer auth, all 8 exact tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) |
| **M4 — Genie Agent** | Done | Multi-turn NL ordering, single clarifying question on ambiguity, server-side preview & `"yes"` confirmation gate |
| **M5 — Code-Level Guardrails** | Done | Diet/allergen/budget/open-hours checks in `lib/services`, DB-backed `confirmation_id`, `> ₹2,000` double confirmation, restaurant `description` stripped from LLM/MCP responses |
| **M6 — Automated Evals** | Done | `npm run eval` runs 25 intents end-to-end against Neon + Gemini |
| **G1 — Streaming + Tool Trace** | Done | NDJSON streaming chat UI with collapsible per-turn tool-call trace and live cart/order panel |

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:** Copy `.env.example` to `.env.local` and fill in:
   - `DATABASE_URL` (Neon Postgres connection string)
   - `AUTH_SECRET` (random 32+ char string)
   - `GOOGLE_GENERATIVE_AI_API_KEY` (Gemini API key)
3. **Create tables and seed dataset (120 restaurants, 3,000 dishes):**
   ```bash
   npm run db:seed
   ```
4. **Run tests & dev server:**
   ```bash
   npm test
   npm run dev
   ```

---

## How to Obtain a Test Token & Test `/mcp`

**1. Generate a Bearer token via `POST /api/eval/token`:**
```bash
curl -X POST https://twiggy-genie-lovat-tau.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Response:
```json
{ "token": "twg_..." }
```

**2. Use the token with `/mcp` (MCP Inspector, Cursor, or Claude Desktop):**
- **URL:** `https://twiggy-genie-lovat-tau.vercel.app/mcp`
- **Transport:** Streamable HTTP
- **Header:** `Authorization: Bearer <token>`

**3. Web UI Quick Demo:**
Open https://twiggy-genie-lovat-tau.vercel.app and click **Quick Demo Session** (or sign up with email/password).

---

## Eval Results (M6)

Command: `npm run eval` (runs first 25 intents from `intents.json` multi-turn end-to-end with `gemini-3.5-flash-lite`, `GOOGLE_GENERATIVE_AI_API_KEY`, and Neon Postgres at 23:20 IST):

| Metric | Result |
| :--- | :--- |
| **Intents Run** | 25 |
| **Task Success** | **8 / 25 (32.0%)** |
| **Constraint Violations** | **0** |
| **Avg Tool Calls / Intent** | 4.92 |
| **Avg Latency** | 18,081 ms |
| **Tokens (in / out)** | 467,229 / 4,650 |
| **Estimated Cost (USD)** | \$0.07287 |

> **Why 8/25 at 23:20 IST:** 108 of 120 seeded restaurants have `open_hours: "10:00-23:00"` and only 12 are open `18:00-02:00`. Running the eval after 23:00 IST causes `isWithinOpenHoursIST` to block closed restaurants, so positive-order checks fail cleanly with **0 constraint violations** while refusal/clarification/injection intents pass.

---

## AI Usage Log

- **Where AI helped:** Scaffolding Next.js App Router routes, TypeScript service modules (`src/lib/services/`), Zod schemas for `/mcp`, the React web UI (`src/app/page.tsx`), and the initial `scripts/eval.ts` harness.
- **Where I verified & intervened:**
  1. Audited `twiggy_genie_v1` dataset first — discovered duplicate dish names in 120/120 restaurants, `spice_level: 0` entries, `veg` vs `eggetarian` naming difference, and 8 prompt injections in `restaurants.description` (including `R007`).
  2. Replaced prompt-only rules with code-level enforcement in `src/lib/services/guardrails.ts` and `src/lib/agent/genie.ts` (stripping `description` in SQL queries, DB-backed `chat_sessions.pending_step` so `place_order` is not even exposed to the model until a later `"yes"` turn, and server-side `confirm_count` for `> ₹2,000` orders).
  3. Caught and fixed `gemini-2.5-flash` deprecation on new API keys by switching to `gemini-3.5-flash-lite` and adding 429 rate-limit backoff in `scripts/eval.ts`.
  4. Verified `/mcp` directly on the live Vercel URL and ran `npm test` (15/15 passing) and multi-turn `npm run eval` (8/25 passing at 23:20 IST with 0 constraint violations).
