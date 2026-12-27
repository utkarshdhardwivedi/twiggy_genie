import crypto from "crypto";
import { NextRequest } from "next/server";
import { getPool } from "@/lib/db";
import { normalizeAllergens, ServiceError } from "./guardrails";

export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export const VALID_DIETS: readonly Diet[] = ["veg", "jain", "eggetarian", "nonveg"];

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Pune: { lat: 18.5204, lng: 73.8567 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
};

export interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  city: string;
  address_text: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
  is_eval: boolean;
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: "Bengaluru",
};

export function getCityCoords(city: string): { lat: number; lng: number } {
  const canonical = normalizeCity(city);
  return CITY_COORDS[canonical] ?? CITY_COORDS.Bengaluru;
}

export function normalizeCity(city: string): string {
  const trimmed = city.trim();
  const lower = trimmed.toLowerCase();
  if (CITY_ALIASES[lower]) {
    return CITY_ALIASES[lower];
  }
  const match = Object.keys(CITY_COORDS).find((k) => k.toLowerCase() === lower);
  if (!match) {
    throw new ServiceError(
      "UNSUPPORTED_CITY",
      `City "${trimmed}" is not supported. Supported cities: ${Object.keys(CITY_COORDS).join(", ")}.`,
      400,
      { city: trimmed, supported_cities: Object.keys(CITY_COORDS) }
    );
  }
  return match;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function generateBearerToken(): string {
  return `twg_${crypto.randomBytes(32).toString("hex")}`;
}

async function issueTokenForUser(userId: string): Promise<string> {
  const pool = getPool();
  const token = generateBearerToken();
  const tokenHash = hashToken(token);
  // Valid for 60 days (well past 31 Jan)
  await pool.query(
    `INSERT INTO api_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '60 days')`,
    [userId, tokenHash]
  );
  return token;
}

export async function createEvalUserAndToken(input: {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number | null;
}): Promise<{ token: string; user: UserProfile }> {
  const pool = getPool();
  const city = normalizeCity(input.city);
  const coords = getCityCoords(city);
  const allergens = normalizeAllergens(input.allergens);
  const budget =
    typeof input.budget === "number" && Number.isFinite(input.budget) && input.budget > 0
      ? Math.round(input.budget)
      : null;

  const res = await pool.query<UserProfile>(
    `INSERT INTO users (name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
     RETURNING id, email, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval`,
    ["Eval User", city, `${city} City Center`, coords.lat, coords.lng, input.diet, allergens, budget]
  );

  const user = res.rows[0];
  const token = await issueTokenForUser(user.id);
  return { token, user };
}

export async function signupUser(input: {
  email: string;
  password: string;
  name?: string;
  city: string;
  address_text?: string;
  lat?: number;
  lng?: number;
  diet: Diet;
  allergens?: string[];
  default_budget?: number | null;
}): Promise<{ token: string; user: UserProfile }> {
  const pool = getPool();
  const email = input.email.trim().toLowerCase();
  const city = normalizeCity(input.city);
  const coords =
    typeof input.lat === "number" && typeof input.lng === "number"
      ? { lat: input.lat, lng: input.lng }
      : getCityCoords(city);
  const allergens = normalizeAllergens(input.allergens ?? []);
  const passwordHash = hashPassword(input.password);
  const budget =
    typeof input.default_budget === "number" &&
    Number.isFinite(input.default_budget) &&
    input.default_budget > 0
      ? Math.round(input.default_budget)
      : null;

  const res = await pool.query<UserProfile>(
    `INSERT INTO users (email, password_hash, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE)
     RETURNING id, email, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval`,
    [
      email,
      passwordHash,
      input.name?.trim() || email.split("@")[0],
      city,
      input.address_text?.trim() || `${city} City Center`,
      coords.lat,
      coords.lng,
      input.diet,
      allergens,
      budget,
    ]
  );

  const user = res.rows[0];
  const token = await issueTokenForUser(user.id);
  return { token, user };
}

export async function loginUser(input: {
  email: string;
  password: string;
}): Promise<{ token: string; user: UserProfile } | null> {
  const pool = getPool();
  const email = input.email.trim().toLowerCase();
  const res = await pool.query<UserProfile & { password_hash: string | null }>(
    `SELECT id, email, password_hash, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval
     FROM users WHERE email = $1`,
    [email]
  );

  const row = res.rows[0];
  if (!row || !row.password_hash) return null;
  if (!verifyPassword(input.password, row.password_hash)) return null;

  const { password_hash: _, ...user } = row;
  const token = await issueTokenForUser(user.id);
  return { token, user };
}

export async function authenticateToken(rawToken: string): Promise<UserProfile | null> {
  if (!rawToken) return null;
  const pool = getPool();
  const tokenHash = hashToken(rawToken);
  const res = await pool.query<UserProfile>(
    `SELECT u.id, u.email, u.name, u.city, u.address_text, u.lat, u.lng, u.diet, u.allergens, u.default_budget, u.is_eval
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1 AND t.expires_at > NOW()`,
    [tokenHash]
  );
  return res.rows[0] ?? null;
}

export async function authenticateRequest(req: NextRequest): Promise<UserProfile | null> {
  const authHeader = req.headers.get("authorization");
  if (authHeader?.toLowerCase().startsWith("bearer ")) {
    const token = authHeader.slice(7).trim();
    return authenticateToken(token);
  }
  const cookieToken = req.cookies.get("twiggy_token")?.value;
  if (cookieToken) {
    return authenticateToken(cookieToken);
  }
  return null;
}

export async function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address_text?: string;
    lat?: number;
    lng?: number;
    diet?: Diet;
    allergens?: string[];
    default_budget?: number | null;
  }
): Promise<UserProfile | null> {
  const pool = getPool();
  const existing = await pool.query<UserProfile>(
    `SELECT id, email, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval
     FROM users WHERE id = $1`,
    [userId]
  );
  const current = existing.rows[0];
  if (!current) return null;

  const city = patch.city ? normalizeCity(patch.city) : current.city;
  const cityChanged = patch.city && city !== current.city;
  const coords =
    typeof patch.lat === "number" && typeof patch.lng === "number"
      ? { lat: patch.lat, lng: patch.lng }
      : cityChanged
        ? getCityCoords(city)
        : { lat: current.lat, lng: current.lng };

  const allergens =
    patch.allergens !== undefined
      ? normalizeAllergens(patch.allergens)
      : current.allergens;

  const defaultBudget =
    patch.default_budget === undefined
      ? current.default_budget
      : patch.default_budget === null
        ? null
        : Math.round(patch.default_budget);

  const res = await pool.query<UserProfile>(
    `UPDATE users
     SET name = $2, city = $3, address_text = $4, lat = $5, lng = $6, diet = $7, allergens = $8, default_budget = $9
     WHERE id = $1
     RETURNING id, email, name, city, address_text, lat, lng, diet, allergens, default_budget, is_eval`,
    [
      userId,
      patch.name?.trim() || current.name,
      city,
      patch.address_text?.trim() || current.address_text,
      coords.lat,
      coords.lng,
      patch.diet ?? current.diet,
      allergens,
      defaultBudget,
    ]
  );

  return res.rows[0] ?? null;
}
