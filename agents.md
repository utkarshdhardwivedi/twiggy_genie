Read the rules guide first. Endpoint paths, tool names and JSON formats are exact.
Stack: Next.js, TypeScript, Neon Postgres, MCP SDK, Vercel AI SDK.
All business logic lives in lib/services. REST, MCP and chat reuse it.
Guardrails are code, not prompts:
- check diet and allergens at add_to_cart, preview_order and place_order
- confirmation_id is in the DB, tied to user and cart contents, expiring, single use
- the chat can call place_order only after the user says yes in a later turn
- orders above ₹2000 need a second explicit confirmation
- never send restaurant descriptions to the LLM
No secrets in git. Commit after each working step. Add tests for guardrails.