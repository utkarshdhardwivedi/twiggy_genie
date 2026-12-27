# India AI Open: Round 2 Build & Official Rules Guide

## 1. Quick Summary (TL;DR — Read This First)

* **Your Status:** AI Engineer · Build (`✓ Shortlisted`)
* **Submission Deadline:** **Sun 27 Dec, 11:59 PM IST** *(Note: The general rules page mentions 26 Dec, while the Round 2 portal specifies **Sun 27 Dec, 11:59 PM IST** — always follow the portal timer and submit early.)*
* **Format:** Solo build, any stack, any AI tools allowed (Cursor, Claude Code, Copilot, etc.), **fresh public GitHub repo** created after 21 Dec 12:00 AM.
* **Scoring:** **50% Project** (100 core points + up to 30 bonus, capped at 100) + **50% AI Walkthrough** (15–20 min live video/mic interview).
* **Critical Constraint:** Mandatory items **only count if they work on your live link**. Links lock upon submission and must stay live until **31 Jan**.
* **The Project:** **Twiggy Genie** — A food delivery backend, a remote authenticated **MCP Server** (`/mcp`), and a web chat agent (**Genie**) with strict code-level guardrails.

---

## 2. Official Dates & Timeline (All times IST)

* **13 Nov – 13 Dec:** Registrations & Track/Level locking (Build vs. Scale).
* **12 – 15 Dec:** Round 1 Test (completed).
* **21 Dec:** Round 1 Results & Round 2 Brief unlocked.
* **21 – 27 Dec:** Round 2 Build window (**Deadline: Sun 27 Dec, 11:59 PM IST**). Late submissions are not accepted.
* **Post-Submission:** 15–20 min AI Walkthrough (one attempt, camera & mic on).
* **11 Jan:** Final Results (Top 20 win ₹1.2 lakh in cash).
* **From 12 Jan:** Company interviews (only for roles you choose to apply to).
* **31 Jan:** Minimum date your live deployment must remain up and accessible.

---

## 3. Official Rules & Fair Play Breakdown

### Eligibility & Tracks

* Students in any year and engineers with up to 5 years of tech experience.
* **Build Level:** Suggested for up to 2 years of experience (opens internships & entry-level roles).
* **Scale Level:** Suggested for 2+ years of experience.
* Ranked strictly within your level (Build vs. Build). Experience is verified before results.

### Solo & AI Usage Policy

* **Solo Only:** No teams. Copied or shared code leads to disqualification.
* **Any AI Tools:** Encouraged, **but** you must understand every line you ship and explain where/why AI helped, where you checked it, and where you didn't use it.
* **Fresh Repo:** Must be created after 21 Dec, 12:00 AM. Organizers read the **commit history** to verify it was built during the window.

### The AI Walkthrough (50% of Final Score)

* **Duration:** 15–20 minutes, **one attempt**.
* **Proctoring:** Camera and mic on (verifies it's you who built it).
* **What they ask:**
  * How your code is structured and why you made specific choices.
  * What broke and how you fixed it.
  * Where AI helped vs. where you intervened.
  * *Specifically for Twiggy Genie:*
    1. Why the `confirmation_id` lives in code (not just the prompt).
    2. How your agent decides to ask vs. act.
    3. One eval failure and what you changed to fix it.

### Privacy & Post-Results

* Everyone receives a score report detailing what was checked and what to fix.
* Shortlisted builders see open roles and apply only to the ones they choose.
* Companies only see your report if you apply to them. Current employers are **never** informed.
* Re-check requests can be submitted within **48 hours** of results.

---

## 4. Round 2 Problem Statement: Twiggy Genie

### Overview

Build an MCP-powered food ordering platform in 6 cities using the provided dataset (`twiggy_genie_v1.zip`: 120 restaurants, 3,000 dishes, 40 sample user intents, and prompt injections embedded in restaurant descriptions).

### 3 Pieces to Build

1. **Twiggy Commerce API:** Restaurants, menus, carts, orders, and an order-status simulator seeded from the dataset.
2. **Twiggy MCP Server:** Remote (**Streamable HTTP**), authenticated per user via Bearer token at `/mcp`.
3. **Genie Web App:** Streaming chat UI, visible tool-call trace, and a live cart panel.

### Suggested Tech Stack

* **Frontend:** Next.js or React
* **Backend:** Node (Express/NestJS) or Python (FastAPI)
* **Database:** Postgres (Neon, Supabase) or MongoDB
* **MCP SDK:** Official MCP TypeScript or Python SDK
* **Agent Framework:** Vercel AI SDK, LangGraph, OpenAI Agents SDK, or Mastra
* **LLM:** Any LLM with tool calling (Gemini, Groq, OpenRouter)

---

## 5. Mandatory Contract (Used by Automated Tests)

Keep these exact endpoint paths, tool names, and JSON formats:

1. **Test Token Endpoint:** `POST /api/eval/token`

   * **Input JSON:**

     ```json
     {
       "diet": "veg" | "jain" | "eggetarian" | "nonveg",
       "allergens": ["..."],
       "city": "...",
       "budget": 500
     }
     ```
   * **Behavior:** Creates a fresh user with that profile and returns:

     ```json
     { "token": "..." }
     ```
   * This token must work as the Bearer token for `/mcp`.

2. **MCP Endpoint:** `/mcp`

   * Authenticated per user with Bearer token.
   * Document in `README.md` how to obtain a test token.

3. **Exact MCP Tool Names:**

   * `search_restaurants`
   * `get_menu`
   * `add_to_cart`
   * `view_cart`
   * `preview_order` *(must return a `confirmation_id`)*
   * `place_order` *(must require that valid, unexpired `confirmation_id`)*
   * `track_order`
   * `cancel_order`

---

## 6. Requirements Breakdown

### Mandatory (Must work on live link)

* **M1 — Auth & Profile:** Sign up/login; profile with address, diet (`veg`, `nonveg`, `jain`, `eggetarian`), allergens, and default budget. Strict per-user isolation for carts and orders.
* **M2 — Commerce API:** Filters (cuisine, veg, price, rating, ETA = `prep_time + distance_travel`), menus, carts, closed-restaurant blocking, and order lifecycle simulator: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`.
* **M3 — MCP Server:** Typed input/output schemas for all 8 tools, per-user auth, works in a real client (Claude Desktop, Cursor, or MCP Inspector). `place_order` **cannot** succeed without a valid, unexpired `confirmation_id` from `preview_order`.
* **M4 — Genie Agent:** Multi-turn NL ordering ("make it two", "swap the paneer for something less spicy"), asks 1 clarifying question when ambiguous, always previews cart and waits for `"yes"` before ordering.
* **M5 — Code-Level Guardrails (Not just prompts!):**
  * Never adds a dish containing user allergens.
  * Never violates user diet.
  * Asks again / requires explicit confirmation above **₹2,000**.
  * Ignores prompt injections hidden in restaurant descriptions.
* **M6 — Evals:** Automated script running **≥ 25 sample intents** end-to-end. Reports: task success, constraint violations, average tool calls, latency, and cost. Put results in `README.md`.

### Good to Have

* **G1:** Streaming replies with a readable tool-call trace.
* **G2:** Preference memory from past orders ("your usual from Meghana's?").
* **G3:** Live order tracking pushed into chat (SSE or WebSocket).

### Bonus (+30 points)

* Voice ordering (speech in & out)
* Hinglish support
* Group orders via shared link
* Time-of-day or weather-based suggestions

---

## 7. Scoring Rubric (Project Half)

| Area | What They Look For | Points |
| :--- | :--- | :--- |
| **Auth & Data Model** | Secure auth, per-user isolation, clean schema | 10 |
| **Commerce API** | Filters, ETA math, lifecycle, closed-restaurant rules | 15 |
| **MCP Server** | Schemas, auth, confirmation flow, real MCP client support | 20 |
| **Agent Quality** | Multi-turn edits, clarifying questions, preview before order | 20 |
| **Guardrails** | Hidden tests (15 tasks): allergen/diet/budget traps, prompt injections | 15 |
| **Evals** | Reproducible script, honest numbers | 10 |
| **Engineering** | Deployment, `README.md`, `ARCHITECTURE.md`, code quality, tests | 10 |
| **Bonus** | Any bonus feature working live | +30 |

*(Core 100 + Bonus 30, capped at 100 for project score.)*

---

## 8. Final Submission Checklist

Before hitting submit on the portal:

* \[ \] **GitHub Repo:** Public, created after 21 Dec 12:00 AM, clean commit history, **zero secrets** in code or git history.
* \[ \] **Live Link:** Verified in an Incognito window; stays live until **31 Jan**.
* \[ \] **`README.md`:** Setup instructions, `.env.example`, test logins, feature status, eval results, how to get a test token, **AI usage log**.
* \[ \] **`ARCHITECTURE.md`:** System diagram, data model, trade-offs.
* \[ \] **Exact Contract:** `/api/eval/token`, `/mcp`, and all 8 MCP tool names verified.
* \[ \] **3-Line Summary (≤ 600 chars):** What it does, how it's built, and what you'd do next *(the AI interview starts from this!)*.
* \[ \] **Confirmation Checkbox:** Confirm repo is public, has both `.md` files, and you understand every line.