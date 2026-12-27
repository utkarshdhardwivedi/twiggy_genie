import { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { UserProfile } from "./auth";
import {
  checkAllergens,
  checkDiet,
  computeTravelMinutes,
  isRestaurantCurrentlyOpen,
  ServiceError,
} from "./guardrails";

export interface CartItemDTO {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  veg_type: string;
  jain_friendly: boolean;
  allergens: string[];
  prep_minutes: number;
}

export interface CartDTO {
  restaurant_id: string | null;
  restaurant_name: string | null;
  currently_open: boolean | null;
  items: CartItemDTO[];
  total_items: number;
  total_amount: number;
  eta_minutes: number | null;
  active_budget: number | null;
}

export async function loadCartWithClient(
  client: PoolClient,
  user: UserProfile,
  options: { lock?: boolean; now?: Date } = {}
): Promise<CartDTO & { cart_id: string | null }> {
  const lockClause = options.lock ? "FOR UPDATE OF c" : "";
  const cartRes = await client.query<{
    id: string;
    restaurant_id: string | null;
    restaurant_name: string | null;
    lat: number | null;
    lng: number | null;
    is_open: boolean | null;
    open_hours: string | null;
  }>(
    `SELECT c.id, c.restaurant_id, r.name AS restaurant_name, r.lat, r.lng, r.is_open, r.open_hours
     FROM carts c
     LEFT JOIN restaurants r ON r.id = c.restaurant_id
     WHERE c.user_id = $1
     ${lockClause}`,
    [user.id]
  );

  const cart = cartRes.rows[0];
  if (!cart || !cart.restaurant_id) {
    return {
      cart_id: cart?.id ?? null,
      restaurant_id: null,
      restaurant_name: null,
      currently_open: null,
      items: [],
      total_items: 0,
      total_amount: 0,
      eta_minutes: null,
      active_budget: user.default_budget,
    };
  }

  const itemsRes = await client.query<{
    dish_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    veg_type: string;
    jain_friendly: boolean;
    allergens: string[];
    prep_minutes: number;
  }>(
    `SELECT ci.dish_id, d.name, ci.quantity, d.price AS unit_price,
            d.veg_type, d.jain_friendly, d.allergens, d.prep_minutes
     FROM cart_items ci
     JOIN dishes d ON d.id = ci.dish_id
     WHERE ci.cart_id = $1
     ORDER BY d.name ASC, ci.dish_id ASC`,
    [cart.id]
  );

  if (itemsRes.rows.length === 0) {
    return {
      cart_id: cart.id,
      restaurant_id: null,
      restaurant_name: null,
      currently_open: null,
      items: [],
      total_items: 0,
      total_amount: 0,
      eta_minutes: null,
      active_budget: user.default_budget,
    };
  }

  const items: CartItemDTO[] = itemsRes.rows.map((row) => ({
    ...row,
    line_total: row.unit_price * row.quantity,
  }));

  const totalItems = items.reduce((sum, i) => sum + i.quantity, 0);
  const totalAmount = items.reduce((sum, i) => sum + i.line_total, 0);
  const maxPrep = items.reduce((m, i) => Math.max(m, i.prep_minutes), 10);
  const travel =
    cart.lat !== null && cart.lng !== null
      ? computeTravelMinutes(user.lat, user.lng, cart.lat, cart.lng)
      : 10;

  return {
    cart_id: cart.id,
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name,
    currently_open:
      cart.is_open !== null && cart.open_hours !== null
        ? isRestaurantCurrentlyOpen(
            {
              is_open: cart.is_open,
              open_hours: cart.open_hours,
            },
            options.now
          )
        : null,
    items,
    total_items: totalItems,
    total_amount: totalAmount,
    eta_minutes: maxPrep + travel,
    active_budget: user.default_budget,
  };
}

export async function viewCart(user: UserProfile, now?: Date): Promise<CartDTO> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    const { cart_id: _, ...cart } = await loadCartWithClient(client, user, { now });
    return cart;
  } finally {
    client.release();
  }
}

/**
 * Sets the quantity of `dish_id` in the user's cart (`quantity = 0` removes it).
 * Enforces: restaurant open, user diet, user allergens, single-restaurant cart, and optional budget cap.
 */
export async function addToCart(
  user: UserProfile,
  input: {
    dish_id: string;
    quantity: number;
    ignore_default_budget?: boolean;
    now?: Date;
  }
): Promise<CartDTO> {
  const qty = Math.trunc(input.quantity);
  if (!Number.isFinite(qty) || qty < 0 || qty > 50) {
    throw new ServiceError(
      "INVALID_QUANTITY",
      "quantity must be an integer between 0 and 50.",
      400
    );
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Ensure cart row exists
    await client.query(
      `INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [user.id]
    );

    const cartRes = await client.query<{ id: string; restaurant_id: string | null }>(
      `SELECT id, restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE`,
      [user.id]
    );
    const cart = cartRes.rows[0];

    if (qty === 0) {
      await client.query(
        `DELETE FROM cart_items WHERE cart_id = $1 AND dish_id = $2`,
        [cart.id, input.dish_id]
      );
      const rem = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM cart_items WHERE cart_id = $1`,
        [cart.id]
      );
      if (rem.rows[0].count === 0) {
        await client.query(
          `UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE id = $1`,
          [cart.id]
        );
      } else {
        await client.query(`UPDATE carts SET updated_at = NOW() WHERE id = $1`, [cart.id]);
      }
      await client.query("COMMIT");
      return viewCart(user);
    }

    // Look up dish and restaurant (never selecting description)
    const dishRes = await client.query<{
      id: string;
      restaurant_id: string;
      name: string;
      veg_type: string;
      jain_friendly: boolean;
      allergens: string[];
      price: number;
      rest_name: string;
      rest_city: string;
      is_open: boolean;
      open_hours: string;
    }>(
      `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.allergens, d.price,
              r.name AS rest_name, r.city AS rest_city, r.is_open, r.open_hours
       FROM dishes d
       JOIN restaurants r ON r.id = d.restaurant_id
       WHERE d.id = $1`,
      [input.dish_id]
    );

    const dish = dishRes.rows[0];
    if (!dish) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${input.dish_id}" was not found.`, 404);
    }

    if (dish.rest_city.toLowerCase() !== user.city.toLowerCase()) {
      throw new ServiceError(
        "CROSS_CITY_ORDER",
        `Restaurant "${dish.rest_name}" (${dish.restaurant_id}) is in ${dish.rest_city}, which does not deliver to your city (${user.city}).`,
        400,
        { restaurant_city: dish.rest_city, user_city: user.city }
      );
    }

    if (!isRestaurantCurrentlyOpen({ is_open: dish.is_open, open_hours: dish.open_hours }, input.now)) {
      throw new ServiceError(
        "RESTAURANT_CLOSED",
        `Restaurant "${dish.rest_name}" (${dish.restaurant_id}) is currently closed.`,
        400,
        { restaurant_id: dish.restaurant_id, open_hours: dish.open_hours, is_open: dish.is_open }
      );
    }

    // Code-level diet & allergen guardrails
    checkDiet(user.diet, dish);
    checkAllergens(user.allergens, dish);

    // Single-restaurant cart enforcement
    if (cart.restaurant_id && cart.restaurant_id !== dish.restaurant_id) {
      throw new ServiceError(
        "DIFFERENT_RESTAURANT",
        `Your cart already has items from restaurant ${cart.restaurant_id}. Remove them before ordering from ${dish.restaurant_id}.`,
        409,
        { current_restaurant_id: cart.restaurant_id, new_restaurant_id: dish.restaurant_id }
      );
    }

    // Compute projected cart total for budget guardrail
    if (user.default_budget && !input.ignore_default_budget) {
      const existingItems = await client.query<{ dish_id: string; price: number; quantity: number }>(
        `SELECT ci.dish_id, d.price, ci.quantity
         FROM cart_items ci
         JOIN dishes d ON d.id = ci.dish_id
         WHERE ci.cart_id = $1`,
        [cart.id]
      );
      let projected = dish.price * qty;
      for (const row of existingItems.rows) {
        if (row.dish_id !== dish.id) {
          projected += row.price * row.quantity;
        }
      }
      if (projected > user.default_budget) {
        throw new ServiceError(
          "BUDGET_EXCEEDED",
          `Cart total ₹${projected} exceeds your budget of ₹${user.default_budget}.`,
          400,
          { projected_total: projected, budget: user.default_budget }
        );
      }
    }

    await client.query(
      `UPDATE carts SET restaurant_id = $2, updated_at = NOW() WHERE id = $1`,
      [cart.id, dish.restaurant_id]
    );

    await client.query(
      `INSERT INTO cart_items (cart_id, dish_id, quantity)
       VALUES ($1, $2, $3)
       ON CONFLICT (cart_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
      [cart.id, dish.id, qty]
    );

    await client.query("COMMIT");
    return viewCart(user);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function clearCart(user: UserProfile): Promise<void> {
  const pool = getPool();
  const cartRes = await pool.query<{ id: string }>(
    `SELECT id FROM carts WHERE user_id = $1`,
    [user.id]
  );
  if (cartRes.rows[0]) {
    await pool.query(`DELETE FROM cart_items WHERE cart_id = $1`, [cartRes.rows[0].id]);
    await pool.query(`UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE id = $1`, [
      cartRes.rows[0].id,
    ]);
  }
}
