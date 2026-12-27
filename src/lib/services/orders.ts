import crypto from "crypto";
import { getPool } from "@/lib/db";
import { UserProfile } from "./auth";
import { CartDTO, loadCartWithClient, viewCart } from "./cart";
import {
  canCancelOrderStatus,
  checkAllergens,
  checkDiet,
  computeCartHash,
  computeOrderStatus,
  isRestaurantCurrentlyOpen,
  OrderStatus,
  ServiceError,
} from "./guardrails";

export interface OrderPreviewDTO {
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartDTO["items"];
  total_amount: number;
  eta_minutes: number;
  delivery_address: string;
  requires_second_confirmation: boolean;
  confirmations_received: number;
  expires_at: string;
}

export interface OrderDTO {
  order_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartDTO["items"];
  total_amount: number;
  delivery_address: string;
  eta_minutes: number;
  status: OrderStatus;
  can_cancel: boolean;
  created_at: string;
  cancelled_at: string | null;
}

export async function previewOrder(
  user: UserProfile,
  options: { max_total?: number; ignore_default_budget?: boolean; now?: Date } = {}
): Promise<OrderPreviewDTO> {
  const cart = await viewCart(user, options.now);
  if (!cart.restaurant_id || cart.items.length === 0) {
    throw new ServiceError("EMPTY_CART", "Your cart is empty.", 400);
  }

  const pool = getPool();
  const restRes = await pool.query<{ id: string; name: string; city: string; is_open: boolean; open_hours: string }>(
    `SELECT id, name, city, is_open, open_hours FROM restaurants WHERE id = $1`,
    [cart.restaurant_id]
  );
  const rest = restRes.rows[0];
  if (!rest || rest.city.toLowerCase() !== user.city.toLowerCase()) {
    throw new ServiceError(
      "CROSS_CITY_ORDER",
      `Restaurant "${cart.restaurant_name}" does not deliver to ${user.city}.`,
      400
    );
  }
  if (!isRestaurantCurrentlyOpen(rest, options.now)) {
    throw new ServiceError(
      "RESTAURANT_CLOSED",
      `Restaurant "${cart.restaurant_name}" is currently closed.`,
      400
    );
  }

  // Re-validate diet & allergens on every item
  for (const item of cart.items) {
    checkDiet(user.diet, {
      id: item.dish_id,
      name: item.name,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
    });
    checkAllergens(user.allergens, {
      id: item.dish_id,
      name: item.name,
      allergens: item.allergens,
    });
  }

  // Budget guardrail
  const activeBudget =
    options.max_total ?? (options.ignore_default_budget ? null : user.default_budget);
  if (activeBudget !== null && cart.total_amount > activeBudget) {
    throw new ServiceError(
      "BUDGET_EXCEEDED",
      `Order total ₹${cart.total_amount} exceeds your budget of ₹${activeBudget}.`,
      400,
      { total_amount: cart.total_amount, budget: activeBudget }
    );
  }

  const cartHash = computeCartHash(
    cart.restaurant_id,
    cart.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
    cart.total_amount
  );
  const confirmationId = `conf_${crypto.randomBytes(16).toString("hex")}`;
  const requiresSecond = cart.total_amount > 2000;

  const ins = await pool.query<{ expires_at: Date }>(
    `INSERT INTO order_confirmations (id, user_id, cart_hash, total_amount, requires_second_confirmation, confirm_count, expires_at)
     VALUES ($1, $2, $3, $4, $5, 0, NOW() + INTERVAL '10 minutes')
     RETURNING expires_at`,
    [confirmationId, user.id, cartHash, cart.total_amount, requiresSecond]
  );

  return {
    confirmation_id: confirmationId,
    restaurant_id: cart.restaurant_id,
    restaurant_name: cart.restaurant_name ?? rest.name,
    items: cart.items,
    total_amount: cart.total_amount,
    eta_minutes: cart.eta_minutes ?? 25,
    delivery_address: user.address_text,
    requires_second_confirmation: requiresSecond,
    confirmations_received: 0,
    expires_at: ins.rows[0].expires_at.toISOString(),
  };
}

/**
 * Places an order using a valid, unexpired, single-use confirmation_id from preview_order.
 * For orders > ₹2000, requires two confirmations recorded server-side (first call records confirm_count=1
 * and rejects with SECOND_CONFIRMATION_REQUIRED; second call places the order).
 */
export async function placeOrder(
  user: UserProfile,
  input: { confirmation_id: string; delivery_address?: string; now?: Date }
): Promise<OrderDTO> {
  if (!input.confirmation_id?.trim()) {
    throw new ServiceError(
      "MISSING_CONFIRMATION",
      "confirmation_id from preview_order is required.",
      400
    );
  }

  const pool = getPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // Lock the cart row and read the cart inside the same transaction
    const cart = await loadCartWithClient(client, user, { lock: true, now: input.now });
    if (!cart.restaurant_id || cart.items.length === 0) {
      throw new ServiceError("EMPTY_CART", "Your cart is empty.", 400);
    }

    const confRes = await client.query<{
      id: string;
      user_id: string;
      cart_hash: string;
      total_amount: number;
      requires_second_confirmation: boolean;
      confirm_count: number;
      first_confirm_at: Date | null;
      used_at: Date | null;
      expires_at: Date;
    }>(
      `SELECT id, user_id, cart_hash, total_amount, requires_second_confirmation,
              confirm_count, first_confirm_at, used_at, expires_at
       FROM order_confirmations
       WHERE id = $1
       FOR UPDATE`,
      [input.confirmation_id.trim()]
    );

    const conf = confRes.rows[0];
    if (!conf) {
      throw new ServiceError(
        "INVALID_CONFIRMATION",
        "confirmation_id does not exist.",
        400
      );
    }
    if (conf.user_id !== user.id) {
      throw new ServiceError(
        "FORBIDDEN_CONFIRMATION",
        "confirmation_id does not belong to this user.",
        403
      );
    }
    if (conf.used_at !== null) {
      throw new ServiceError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation_id has already been used.",
        409
      );
    }
    if (conf.expires_at.getTime() <= Date.now()) {
      throw new ServiceError(
        "CONFIRMATION_EXPIRED",
        "This confirmation_id has expired. Please call preview_order again.",
        400
      );
    }

    const currentCartHash = computeCartHash(
      cart.restaurant_id,
      cart.items.map((i) => ({ dish_id: i.dish_id, quantity: i.quantity })),
      cart.total_amount
    );
    if (currentCartHash !== conf.cart_hash) {
      throw new ServiceError(
        "CART_CHANGED",
        "Cart contents changed after preview_order. Please call preview_order again.",
        409
      );
    }

    // Re-check restaurant city + open + diet + allergens
    const restRes = await client.query<{ id: string; name: string; city: string; is_open: boolean; open_hours: string }>(
      `SELECT id, name, city, is_open, open_hours FROM restaurants WHERE id = $1`,
      [cart.restaurant_id]
    );
    const rest = restRes.rows[0];
    if (!rest || rest.city.toLowerCase() !== user.city.toLowerCase()) {
      throw new ServiceError(
        "CROSS_CITY_ORDER",
        `Restaurant "${cart.restaurant_name}" does not deliver to ${user.city}.`,
        400
      );
    }
    if (!isRestaurantCurrentlyOpen(rest, input.now)) {
      throw new ServiceError(
        "RESTAURANT_CLOSED",
        `Restaurant "${cart.restaurant_name}" is currently closed.`,
        400
      );
    }

    for (const item of cart.items) {
      checkDiet(user.diet, {
        id: item.dish_id,
        name: item.name,
        veg_type: item.veg_type,
        jain_friendly: item.jain_friendly,
      });
      checkAllergens(user.allergens, {
        id: item.dish_id,
        name: item.name,
        allergens: item.allergens,
      });
    }

    // Server-side ₹2,000 second confirmation enforcement (model cannot bypass via a flag)
    if (conf.requires_second_confirmation && conf.confirm_count < 1) {
      await client.query(
        `UPDATE order_confirmations SET confirm_count = 1, first_confirm_at = NOW() WHERE id = $1`,
        [conf.id]
      );
      await client.query("COMMIT");
      throw new ServiceError(
        "SECOND_CONFIRMATION_REQUIRED",
        `Order total ₹${conf.total_amount} exceeds ₹2,000. First confirmation recorded; ask the user to explicitly confirm again before retrying.`,
        409,
        {
          confirmation_id: conf.id,
          total_amount: conf.total_amount,
          confirmations_received: 1,
          confirmations_required: 2,
          retry_after_seconds: 5,
        }
      );
    }

    if (
      conf.requires_second_confirmation &&
      conf.first_confirm_at &&
      Date.now() - conf.first_confirm_at.getTime() < 5000
    ) {
      const remainingMs = 5000 - (Date.now() - conf.first_confirm_at.getTime());
      throw new ServiceError(
        "CONFIRMATION_COOLDOWN",
        `Order total ₹${conf.total_amount} exceeds ₹2,000. Wait for explicit user confirmation (at least ${Math.ceil(remainingMs / 1000)}s) before calling place_order again.`,
        409,
        {
          confirmation_id: conf.id,
          total_amount: conf.total_amount,
          retry_after_seconds: Math.ceil(remainingMs / 1000),
        }
      );
    }

    // Consume confirmation (single-use)
    await client.query(
      `UPDATE order_confirmations SET confirm_count = confirm_count + 1, used_at = NOW() WHERE id = $1`,
      [conf.id]
    );

    const orderId = `ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const deliveryAddress = input.delivery_address?.trim() || user.address_text;
    const etaMinutes = cart.eta_minutes ?? 25;

    const orderRes = await client.query<{ created_at: Date }>(
      `INSERT INTO orders (id, user_id, restaurant_id, items_json, total_amount, delivery_address, eta_minutes, confirmation_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING created_at`,
      [
        orderId,
        user.id,
        cart.restaurant_id,
        JSON.stringify(cart.items),
        cart.total_amount,
        deliveryAddress,
        etaMinutes,
        conf.id,
      ]
    );

    // Clear user's cart
    const userCart = await client.query<{ id: string }>(
      `SELECT id FROM carts WHERE user_id = $1`,
      [user.id]
    );
    if (userCart.rows[0]) {
      await client.query(`DELETE FROM cart_items WHERE cart_id = $1`, [userCart.rows[0].id]);
      await client.query(
        `UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE id = $1`,
        [userCart.rows[0].id]
      );
    }

    await client.query("COMMIT");

    return {
      order_id: orderId,
      restaurant_id: cart.restaurant_id,
      restaurant_name: cart.restaurant_name ?? rest.name,
      items: cart.items,
      total_amount: cart.total_amount,
      delivery_address: deliveryAddress,
      eta_minutes: etaMinutes,
      status: "PLACED",
      can_cancel: true,
      created_at: orderRes.rows[0].created_at.toISOString(),
      cancelled_at: null,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function trackOrder(
  user: UserProfile,
  orderId: string
): Promise<OrderDTO> {
  const pool = getPool();
  const res = await pool.query<{
    id: string;
    restaurant_id: string;
    restaurant_name: string;
    items_json: CartDTO["items"];
    total_amount: number;
    delivery_address: string;
    eta_minutes: number;
    created_at: Date;
    cancelled_at: Date | null;
  }>(
    `SELECT o.id, o.restaurant_id, r.name AS restaurant_name, o.items_json,
            o.total_amount, o.delivery_address, o.eta_minutes, o.created_at, o.cancelled_at
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.id = $1 AND o.user_id = $2`,
    [orderId, user.id]
  );

  const row = res.rows[0];
  if (!row) {
    throw new ServiceError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`, 404);
  }

  const status = computeOrderStatus(row.created_at, row.cancelled_at);
  return {
    order_id: row.id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    items: row.items_json,
    total_amount: row.total_amount,
    delivery_address: row.delivery_address,
    eta_minutes: row.eta_minutes,
    status,
    can_cancel: canCancelOrderStatus(status),
    created_at: row.created_at.toISOString(),
    cancelled_at: row.cancelled_at ? row.cancelled_at.toISOString() : null,
  };
}

export async function cancelOrder(
  user: UserProfile,
  orderId: string
): Promise<OrderDTO> {
  const current = await trackOrder(user, orderId);
  if (current.status === "CANCELLED") {
    return current;
  }
  if (!canCancelOrderStatus(current.status)) {
    throw new ServiceError(
      "CANNOT_CANCEL",
      `Order "${orderId}" is already ${current.status} and can no longer be cancelled.`,
      409,
      { status: current.status }
    );
  }

  const pool = getPool();
  await pool.query(
    `UPDATE orders SET cancelled_at = NOW() WHERE id = $1 AND user_id = $2`,
    [orderId, user.id]
  );

  return trackOrder(user, orderId);
}

export async function listOrders(user: UserProfile): Promise<OrderDTO[]> {
  const pool = getPool();
  const res = await pool.query<{
    id: string;
    restaurant_id: string;
    restaurant_name: string;
    items_json: CartDTO["items"];
    total_amount: number;
    delivery_address: string;
    eta_minutes: number;
    created_at: Date;
    cancelled_at: Date | null;
  }>(
    `SELECT o.id, o.restaurant_id, r.name AS restaurant_name, o.items_json,
            o.total_amount, o.delivery_address, o.eta_minutes, o.created_at, o.cancelled_at
     FROM orders o
     JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = $1
     ORDER BY o.created_at DESC
     LIMIT 20`,
    [user.id]
  );

  return res.rows.map((row) => {
    const status = computeOrderStatus(row.created_at, row.cancelled_at);
    return {
      order_id: row.id,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      items: row.items_json,
      total_amount: row.total_amount,
      delivery_address: row.delivery_address,
      eta_minutes: row.eta_minutes,
      status,
      can_cancel: canCancelOrderStatus(status),
      created_at: row.created_at.toISOString(),
      cancelled_at: row.cancelled_at ? row.cancelled_at.toISOString() : null,
    };
  });
}
