import { getPool } from "@/lib/db";
import { normalizeCity, UserProfile } from "./auth";
import {
  computeTravelMinutes,
  findMatchedAllergens,
  isDietAllowed,
  isRestaurantCurrentlyOpen,
  ServiceError,
} from "./guardrails";

export interface RestaurantDTO {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  currently_open: boolean;
  price_band: number;
  travel_minutes: number;
  estimated_eta_minutes: number;
}

export interface DishDTO {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  eta_minutes: number;
  diet_ok: boolean;
  allergen_safe: boolean;
  blocked_reasons: string[];
}

export interface SearchRestaurantsInput {
  city?: string;
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price_band?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  open_now?: boolean;
  limit?: number;
}

/**
 * Search restaurants for the user.
 * NOTE: Never selects or returns `restaurants.description` to prevent prompt injections from reaching the LLM.
 */
export async function searchRestaurants(
  user: UserProfile,
  input: SearchRestaurantsInput = {}
): Promise<{ restaurants: RestaurantDTO[]; total_matches: number }> {
  const pool = getPool();
  const targetCity = input.city?.trim() ? normalizeCity(input.city) : user.city;

  const conditions: string[] = ["LOWER(r.city) = LOWER($1)"];
  const params: unknown[] = [targetCity];

  if (input.cuisine?.trim()) {
    params.push(`%${input.cuisine.trim()}%`);
    conditions.push(`r.cuisine ILIKE $${params.length}`);
  }

  if (input.query?.trim()) {
    params.push(`%${input.query.trim()}%`);
    const idx = params.length;
    conditions.push(
      `(r.name ILIKE $${idx} OR r.cuisine ILIKE $${idx} OR EXISTS (
        SELECT 1 FROM dishes d WHERE d.restaurant_id = r.id AND d.name ILIKE $${idx}
      ))`
    );
  }

  if (typeof input.max_price_band === "number") {
    params.push(input.max_price_band);
    conditions.push(`r.price_band <= $${params.length}`);
  }

  if (typeof input.min_rating === "number") {
    params.push(input.min_rating);
    conditions.push(`r.rating >= $${params.length}`);
  }

  if (input.veg_only) {
    conditions.push(
      `EXISTS (SELECT 1 FROM dishes d WHERE d.restaurant_id = r.id AND d.veg_type = 'veg')`
    );
  }

  const sql = `
    SELECT
      r.id, r.name, r.city, r.cuisine, r.lat, r.lng, r.rating,
      r.open_hours, r.is_open, r.price_band,
      COALESCE((SELECT MIN(d.prep_minutes) FROM dishes d WHERE d.restaurant_id = r.id), 15) AS min_prep
    FROM restaurants r
    WHERE ${conditions.join(" AND ")}
    ORDER BY r.rating DESC, r.id ASC
  `;

  const res = await pool.query<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    lat: number;
    lng: number;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
    min_prep: number;
  }>(sql, params);

  const now = new Date();
  let mapped: RestaurantDTO[] = res.rows.map((r) => {
    const travel = computeTravelMinutes(user.lat, user.lng, r.lat, r.lng);
    const eta = travel + Number(r.min_prep);
    const currentlyOpen = isRestaurantCurrentlyOpen(r, now);
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      currently_open: currentlyOpen,
      price_band: r.price_band,
      travel_minutes: travel,
      estimated_eta_minutes: eta,
    };
  });

  if (input.open_now) {
    mapped = mapped.filter((r) => r.currently_open);
  }
  if (typeof input.max_eta_minutes === "number") {
    mapped = mapped.filter((r) => r.estimated_eta_minutes <= input.max_eta_minutes!);
  }

  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);
  return {
    restaurants: mapped.slice(0, limit),
    total_matches: mapped.length,
  };
}

/**
 * Fetch a restaurant's menu with per-dish safety annotations for the current user.
 * NOTE: Never selects or returns `restaurants.description`.
 */
export async function getMenu(
  user: UserProfile,
  input: {
    restaurant_id: string;
    safe_only?: boolean;
    max_price?: number;
    max_spice?: number;
    query?: string;
  }
): Promise<{ restaurant: RestaurantDTO; dishes: DishDTO[] }> {
  const pool = getPool();
  const rRes = await pool.query<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    lat: number;
    lng: number;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
  }>(
    `SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
     FROM restaurants WHERE id = $1`,
    [input.restaurant_id]
  );

  const r = rRes.rows[0];
  if (!r) {
    throw new ServiceError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${input.restaurant_id}" was not found.`,
      404
    );
  }

  const dRes = await pool.query<{
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: "veg" | "egg" | "nonveg";
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    rating: number;
  }>(
    `SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating
     FROM dishes WHERE restaurant_id = $1
     ORDER BY rating DESC, price ASC, id ASC`,
    [input.restaurant_id]
  );

  const travel = computeTravelMinutes(user.lat, user.lng, r.lat, r.lng);
  const minPrep = dRes.rows.reduce((m, d) => Math.min(m, d.prep_minutes), 30);

  const restaurant: RestaurantDTO = {
    ...r,
    currently_open: isRestaurantCurrentlyOpen(r),
    travel_minutes: travel,
    estimated_eta_minutes: travel + minPrep,
  };

  let dishes: DishDTO[] = dRes.rows.map((d) => {
    const dietOk = isDietAllowed(user.diet, d);
    const matchedAllergens = findMatchedAllergens(user.allergens, d.allergens);
    const allergenSafe = matchedAllergens.length === 0;
    const blockedReasons: string[] = [];
    if (!dietOk) blockedReasons.push(`violates ${user.diet} diet`);
    if (!allergenSafe) {
      blockedReasons.push(`contains allergen(s): ${matchedAllergens.join(", ")}`);
    }
    return {
      ...d,
      eta_minutes: d.prep_minutes + travel,
      diet_ok: dietOk,
      allergen_safe: allergenSafe,
      blocked_reasons: blockedReasons,
    };
  });

  if (input.safe_only) {
    dishes = dishes.filter((d) => d.diet_ok && d.allergen_safe);
  }
  if (typeof input.max_price === "number") {
    dishes = dishes.filter((d) => d.price <= input.max_price!);
  }
  if (typeof input.max_spice === "number") {
    dishes = dishes.filter((d) => d.spice_level <= input.max_spice!);
  }
  if (input.query?.trim()) {
    const q = input.query.trim().toLowerCase();
    dishes = dishes.filter((d) => d.name.toLowerCase().includes(q));
  }

  return { restaurant, dishes };
}
