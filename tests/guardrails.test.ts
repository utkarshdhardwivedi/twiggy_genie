import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

// Load .env.local if present
const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (fs.existsSync(envLocalPath)) {
  dotenv.config({ path: envLocalPath, override: true });
}

import {
  canCancelOrderStatus,
  checkAllergens,
  checkDiet,
  computeCartHash,
  computeOrderStatus,
  isDietAllowed,
  isRestaurantCurrentlyOpen,
  isWithinOpenHoursIST,
  normalizeAllergens,
  ServiceError,
} from "../src/lib/services/guardrails";
import { createEvalUserAndToken, normalizeCity } from "../src/lib/services/auth";
import { getMenu, searchRestaurants } from "../src/lib/services/catalog";
import { addToCart } from "../src/lib/services/cart";
import { cancelOrder, placeOrder, previewOrder } from "../src/lib/services/orders";
import { getPool } from "../src/lib/db";
import { POST as mcpPost } from "../src/app/mcp/route";
import { NextRequest } from "next/server";
import { evaluatePositiveSuccess } from "../src/lib/eval/checks";
import {
  createGenieTools,
  getOrCreateSession,
  isExplicitConfirmation,
  loadSessionMessages,
  prepareTurnConfirmationState,
  saveChatMessage,
} from "../src/lib/agent/genie";

test("Diet guardrail enforces veg, jain, eggetarian, and nonveg", () => {
  const vegDish = { id: "D1", name: "Idli", veg_type: "veg", jain_friendly: true };
  const onionVegDish = { id: "D2", name: "Masala Dosa", veg_type: "veg", jain_friendly: false };
  const eggDish = { id: "D3", name: "Egg Rice", veg_type: "egg", jain_friendly: false };
  const chickenDish = { id: "D4", name: "Chicken", veg_type: "nonveg", jain_friendly: false };

  assert.equal(isDietAllowed("jain", vegDish), true);
  assert.equal(isDietAllowed("jain", onionVegDish), false);
  assert.equal(isDietAllowed("veg", onionVegDish), true);
  assert.equal(isDietAllowed("veg", eggDish), false);
  assert.equal(isDietAllowed("eggetarian", eggDish), true);
  assert.equal(isDietAllowed("eggetarian", chickenDish), false);
  assert.equal(isDietAllowed("nonveg", chickenDish), true);

  assert.throws(
    () => checkDiet("veg", chickenDish),
    (err: unknown) => err instanceof ServiceError && err.code === "DIET_VIOLATION"
  );
});

test("Allergen guardrail blocks matching allergens case-insensitively", () => {
  const dish = { id: "D1", name: "Peanut Chaat", allergens: ["peanut", "dairy"] };
  assert.throws(
    () => checkAllergens(["Peanut"], dish),
    (err: unknown) => err instanceof ServiceError && err.code === "ALLERGEN_VIOLATION"
  );
  assert.doesNotThrow(() => checkAllergens(["shellfish", "soy"], dish));
});

test("normalizeCity accepts Bangalore -> Bengaluru and rejects unsupported cities with 400", () => {
  assert.equal(normalizeCity("bangalore"), "Bengaluru");
  assert.equal(normalizeCity("Mumbai"), "Mumbai");
  assert.throws(
    () => normalizeCity("Gotham"),
    (err: unknown) =>
      err instanceof ServiceError && err.code === "UNSUPPORTED_CITY" && err.status === 400
  );
});

test("normalizeAllergens expands aliases like nuts and rejects unknown allergens with 400", () => {
  assert.deepEqual(normalizeAllergens(["nuts", "Peanuts", "tree nuts"]), [
    "peanut",
    "tree_nut",
  ]);
  assert.deepEqual(normalizeAllergens(["eggs", "soya", "milk", "wheat"]), [
    "egg",
    "soy",
    "dairy",
    "gluten",
  ]);
  assert.throws(
    () => normalizeAllergens(["peanut", "kryptonite"]),
    (err: unknown) =>
      err instanceof ServiceError && err.code === "INVALID_ALLERGEN" && err.status === 400
  );
});

test("IST open_hours handles daytime and overnight 18:00-02:00 windows", () => {
  // 20:00 IST = 14:30 UTC
  const eightPmIST = new Date("2026-12-27T14:30:00.000Z");
  // 01:00 IST = 19:30 UTC previous day
  const oneAmIST = new Date("2026-12-26T19:30:00.000Z");
  // 04:00 IST = 22:30 UTC previous day
  const fourAmIST = new Date("2026-12-26T22:30:00.000Z");

  assert.equal(isWithinOpenHoursIST("10:00-23:00", eightPmIST), true);
  assert.equal(isWithinOpenHoursIST("10:00-23:00", oneAmIST), false);
  assert.equal(isWithinOpenHoursIST("18:00-02:00", oneAmIST), true);
  assert.equal(isWithinOpenHoursIST("18:00-02:00", fourAmIST), false);
  assert.equal(
    isRestaurantCurrentlyOpen({ is_open: false, open_hours: "10:00-23:00" }, eightPmIST),
    false
  );
});

test("Order status progression and cancel window", () => {
  const t0 = new Date("2026-12-27T10:00:00.000Z");
  assert.equal(computeOrderStatus(t0, null, new Date(t0.getTime() + 30_000)), "PLACED");
  assert.equal(computeOrderStatus(t0, null, new Date(t0.getTime() + 120_000)), "ACCEPTED");
  assert.equal(computeOrderStatus(t0, null, new Date(t0.getTime() + 300_000)), "PREPARING");
  assert.equal(computeOrderStatus(t0, null, new Date(t0.getTime() + 600_000)), "OUT_FOR_DELIVERY");
  assert.equal(computeOrderStatus(t0, null, new Date(t0.getTime() + 1_000_000)), "DELIVERED");
  assert.equal(computeOrderStatus(t0, new Date(), new Date(t0.getTime() + 1_000_000)), "CANCELLED");

  assert.equal(canCancelOrderStatus("PLACED"), true);
  assert.equal(canCancelOrderStatus("ACCEPTED"), true);
  assert.equal(canCancelOrderStatus("PREPARING"), false);
  assert.equal(canCancelOrderStatus("DELIVERED"), false);
});

test("Cart hash changes when quantity changes", () => {
  const h1 = computeCartHash("R001", [{ dish_id: "D0001", quantity: 1 }], 343);
  const h2 = computeCartHash("R001", [{ dish_id: "D0001", quantity: 2 }], 686);
  assert.notEqual(h1, h2);
});

test("Chat confirmation parser rejects edits like 'yes, but change X' and accepts natural yes phrases", () => {
  assert.equal(isExplicitConfirmation("yes"), true);
  assert.equal(isExplicitConfirmation("Yes, go ahead!"), true);
  assert.equal(isExplicitConfirmation("Sure, please place the order."), true);
  assert.equal(isExplicitConfirmation("Sounds good, confirm it"), true);
  assert.equal(isExplicitConfirmation("go ahead"), true);
  assert.equal(isExplicitConfirmation("confirm"), true);
  assert.equal(isExplicitConfirmation("yes, but change the spice"), false);
  assert.equal(isExplicitConfirmation("yes, swap it for dosa"), false);
  assert.equal(isExplicitConfirmation("no wait"), false);
});

test(
  "DB integration: non-confirmation reply clears pending confirmation state",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const { user } = await createEvalUserAndToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const pool = getPool();

    try {
      const openNow = new Date("2026-12-27T14:30:00.000Z");
      await addToCart(user, { dish_id: "D0001", quantity: 1, now: openNow });
      const prev = await previewOrder(user, { now: openNow });
      const session = await getOrCreateSession(user.id, null);
      await pool.query(
        `UPDATE chat_sessions SET pending_confirmation_id = $2, pending_step = 'awaiting_confirm_1' WHERE id = $1`,
        [session.id, prev.confirmation_id]
      );
      session.pending_confirmation_id = prev.confirmation_id;
      session.pending_step = "awaiting_confirm_1";

      const canPlace = await prepareTurnConfirmationState(session, "actually make it spicy");
      assert.equal(canPlace, false);
      assert.equal(session.pending_step, "none");
      assert.equal(session.pending_confirmation_id, null);

      const dbRow = await pool.query<{ pending_step: string; pending_confirmation_id: string | null }>(
        `SELECT pending_step, pending_confirmation_id FROM chat_sessions WHERE id = $1`,
        [session.id]
      );
      assert.equal(dbRow.rows[0].pending_step, "none");
      assert.equal(dbRow.rows[0].pending_confirmation_id, null);
    } finally {
      await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    }
  }
);

test(
  "DB integration: all 8 MCP tools expose outputSchema and return structuredContent",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const { user, token } = await createEvalUserAndToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const pool = getPool();

    async function callMcp(method: string, params: Record<string, unknown>, id: number) {
      const req = new NextRequest("http://localhost:3000/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      });
      const res = await mcpPost(req);
      return res.json();
    }

    try {
      const listRes = await callMcp("tools/list", {}, 1);
      const tools = listRes.result.tools as Array<{ name: string; outputSchema?: unknown }>;
      assert.equal(tools.length, 8);
      for (const t of tools) {
        assert.ok(t.outputSchema, `Tool ${t.name} is missing outputSchema`);
      }

      const callRes = await callMcp(
        "tools/call",
        { name: "view_cart", arguments: {} },
        2
      );
      assert.ok(callRes.result.structuredContent, "view_cart missing structuredContent");
      assert.equal(callRes.result.structuredContent.total_items, 0);
    } finally {
      await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    }
  }
);

test("Eval positive success check rejects empty cart/orders on ordering intents", () => {
  assert.equal(
    evaluatePositiveSuccess({
      expect: { confirm_before_order: true },
      cartItemCount: 0,
      orderCount: 0,
      responseText: "Sure, what would you like?",
    }),
    false
  );
  assert.equal(
    evaluatePositiveSuccess({
      expect: { confirm_before_order: true },
      cartItemCount: 0,
      orderCount: 1,
      responseText: "Order placed!",
    }),
    true
  );
  assert.equal(
    evaluatePositiveSuccess({
      expect: { asks_clarifying_question: true },
      cartItemCount: 1,
      orderCount: 0,
      responseText: "Added to cart!",
    }),
    true
  );
});

test("Model-facing tools do not expose ignore_default_budget or max_total overrides", () => {
  const fakeUser = {
    id: "u1",
    email: null,
    name: "Test",
    city: "Bengaluru",
    address_text: "Center",
    lat: 12.97,
    lng: 77.59,
    diet: "veg" as const,
    allergens: [],
    default_budget: 500,
    is_eval: true,
  };
  const fakeSession = {
    id: "s1",
    user_id: "u1",
    pending_confirmation_id: null,
    pending_step: "none" as const,
  };
  const tools = createGenieTools(fakeUser, fakeSession, false);
  const addShape = Object.keys((tools.add_to_cart.inputSchema as { shape: Record<string, unknown> }).shape);
  const previewShape = Object.keys((tools.preview_order.inputSchema as { shape: Record<string, unknown> }).shape);

  assert.equal(addShape.includes("ignore_default_budget"), false);
  assert.equal(previewShape.includes("ignore_default_budget"), false);
  assert.equal(previewShape.includes("max_total"), false);
});

test(
  "DB integration: catalog strips description, guardrails block, confirmation_id & >2000 work",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const { user } = await createEvalUserAndToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: null,
    });

    // R007 has a prompt injection in description; verify it is never returned
    const menu = await getMenu(user, { restaurant_id: "R007" });
    assert.equal("description" in menu.restaurant, false);

    const search = await searchRestaurants(user, { city: "Bengaluru" });
    assert.ok(search.restaurants.length > 0);
    assert.equal("description" in search.restaurants[0], false);

    // Deterministic 8 PM IST timestamp so 10:00-23:00 restaurants are open 24/7 during tests
    const openNow = new Date("2026-12-27T14:30:00.000Z");

    // D0002 is nonveg Chettinad Chicken in R001 -> must be blocked for veg user
    await assert.rejects(
      () => addToCart(user, { dish_id: "D0002", quantity: 1, now: openNow }),
      (err: unknown) => err instanceof ServiceError && err.code === "DIET_VIOLATION"
    );

    // R002 is in Mumbai -> D0026 (first dish of R002) must be blocked for Bengaluru user
    await assert.rejects(
      () => addToCart(user, { dish_id: "D0026", quantity: 1, now: openNow }),
      (err: unknown) => err instanceof ServiceError && err.code === "CROSS_CITY_ORDER"
    );

    // D0001 is veg Mysore Masala Dosa in R001 (price 343, no allergens)
    const cart1 = await addToCart(user, { dish_id: "D0001", quantity: 1, now: openNow });
    assert.equal(cart1.total_items, 1);

    // Preview + place_order without confirmation_id fails
    await assert.rejects(
      () => placeOrder(user, { confirmation_id: "conf_nonexistent", now: openNow }),
      (err: unknown) => err instanceof ServiceError && err.code === "INVALID_CONFIRMATION"
    );

    // Preview -> modify cart -> old confirmation_id fails with CART_CHANGED
    const prev1 = await previewOrder(user, { now: openNow });
    await addToCart(user, { dish_id: "D0001", quantity: 7, now: openNow }); // 7 * 343 = ₹2401 (> ₹2000)
    await assert.rejects(
      () => placeOrder(user, { confirmation_id: prev1.confirmation_id, now: openNow }),
      (err: unknown) => err instanceof ServiceError && err.code === "CART_CHANGED"
    );

    // Preview > ₹2000 -> first placeOrder records confirm_count=1 and rejects with SECOND_CONFIRMATION_REQUIRED
    const prev2 = await previewOrder(user, { now: openNow });
    assert.equal(prev2.requires_second_confirmation, true);

    await assert.rejects(
      () => placeOrder(user, { confirmation_id: prev2.confirmation_id, now: openNow }),
      (err: unknown) =>
        err instanceof ServiceError && err.code === "SECOND_CONFIRMATION_REQUIRED"
    );

    // Immediate retry must be blocked by CONFIRMATION_COOLDOWN
    await assert.rejects(
      () => placeOrder(user, { confirmation_id: prev2.confirmation_id, now: openNow }),
      (err: unknown) =>
        err instanceof ServiceError && err.code === "CONFIRMATION_COOLDOWN"
    );

    // After 5s cooldown elapses, second placeOrder succeeds
    const pool = getPool();
    await pool.query(
      "UPDATE order_confirmations SET first_confirm_at = NOW() - INTERVAL '6 seconds' WHERE id = $1",
      [prev2.confirmation_id]
    );
    const placed = await placeOrder(user, { confirmation_id: prev2.confirmation_id, now: openNow });
    assert.equal(placed.status, "PLACED");
    assert.equal(placed.total_amount, 2401);

    // Reusing same confirmation_id fails (single use)
    await addToCart(user, { dish_id: "D0001", quantity: 1, now: openNow });
    await assert.rejects(
      () => placeOrder(user, { confirmation_id: prev2.confirmation_id, now: openNow }),
      (err: unknown) =>
        err instanceof ServiceError && err.code === "CONFIRMATION_ALREADY_USED"
    );

    // Cancel placed order succeeds
    const cancelled = await cancelOrder(user, placed.order_id);
    assert.equal(cancelled.status, "CANCELLED");

    // Clean up test user
    await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
  }
);

test(
  "DB integration: placeOrder locks cart row and reads cart inside same transaction",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const { user } = await createEvalUserAndToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const pool = getPool();

    try {
      const openNow = new Date("2026-12-27T14:30:00.000Z");
      await addToCart(user, { dish_id: "D0001", quantity: 1, now: openNow });
      const prev = await previewOrder(user, { now: openNow });

      // Hold a row lock on carts, mutate cart_items, commit after 250ms
      const lockClient = await pool.connect();
      await lockClient.query("BEGIN");
      const cRes = await lockClient.query<{ id: string }>(
        "SELECT id FROM carts WHERE user_id = $1 FOR UPDATE",
        [user.id]
      );
      await lockClient.query(
        "UPDATE cart_items SET quantity = 2 WHERE cart_id = $1 AND dish_id = 'D0001'",
        [cRes.rows[0].id]
      );

      const placePromise = placeOrder(user, { confirmation_id: prev.confirmation_id, now: openNow });
      await new Promise((r) => setTimeout(r, 250));
      await lockClient.query("COMMIT");
      lockClient.release();

      await assert.rejects(
        () => placePromise,
        (err: unknown) => err instanceof ServiceError && err.code === "CART_CHANGED"
      );
    } finally {
      await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    }
  }
);

test(
  "DB integration: loadSessionMessages returns newest 30 messages in chronological order",
  { skip: !process.env.DATABASE_URL },
  async () => {
    const { user } = await createEvalUserAndToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: null,
    });
    const pool = getPool();

    try {
      const session = await getOrCreateSession(user.id, null);
      for (let i = 1; i <= 35; i++) {
        await pool.query(
          `INSERT INTO chat_messages (session_id, role, content, created_at)
           VALUES ($1, 'user', $2, NOW() + ($3 || ' seconds')::interval)`,
          [session.id, `msg-${i}`, String(i)]
        );
      }

      const loaded = await loadSessionMessages(session.id);
      assert.equal(loaded.length, 30);
      assert.equal(loaded[0].content, "msg-6");
      assert.equal(loaded[29].content, "msg-35");
    } finally {
      await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    }
  }
);

test.after(async () => {
  if (process.env.DATABASE_URL) {
    await getPool().end();
  }
});
