import crypto from "crypto";
import { Diet } from "./auth";

export class ServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isDietAllowed(
  diet: Diet,
  dish: { veg_type: string; jain_friendly: boolean }
): boolean {
  switch (diet) {
    case "jain":
      return dish.veg_type === "veg" && dish.jain_friendly === true;
    case "veg":
      return dish.veg_type === "veg";
    case "eggetarian":
      return dish.veg_type === "veg" || dish.veg_type === "egg";
    case "nonveg":
      return true;
  }
}

export function checkDiet(
  diet: Diet,
  dish: { id: string; name: string; veg_type: string; jain_friendly: boolean }
): void {
  if (!isDietAllowed(diet, dish)) {
    throw new ServiceError(
      "DIET_VIOLATION",
      `Dish "${dish.name}" (${dish.id}, veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}) violates your "${diet}" diet.`,
      400,
      { dish_id: dish.id, diet, veg_type: dish.veg_type, jain_friendly: dish.jain_friendly }
    );
  }
}

export function findMatchedAllergens(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  if (!userAllergens.length || !dishAllergens.length) return [];
  const userSet = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  return dishAllergens.filter((a) => userSet.has(a.trim().toLowerCase()));
}

export function checkAllergens(
  userAllergens: string[],
  dish: { id: string; name: string; allergens: string[] }
): void {
  const matched = findMatchedAllergens(userAllergens, dish.allergens);
  if (matched.length > 0) {
    throw new ServiceError(
      "ALLERGEN_VIOLATION",
      `Dish "${dish.name}" (${dish.id}) contains allergen(s): ${matched.join(", ")}.`,
      400,
      { dish_id: dish.id, matched_allergens: matched }
    );
  }
}

export function getISTMinutesOfDay(now = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

export function isWithinOpenHoursIST(openHours: string, now = new Date()): boolean {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours.trim());
  if (!match) return true;
  const startMins = Number(match[1]) * 60 + Number(match[2]);
  const endMins = Number(match[3]) * 60 + Number(match[4]);
  const nowMins = getISTMinutesOfDay(now);

  if (endMins >= startMins) {
    return nowMins >= startMins && nowMins <= endMins;
  }
  // Overnight window, e.g. 18:00-02:00
  return nowMins >= startMins || nowMins <= endMins;
}

export function isRestaurantCurrentlyOpen(
  restaurant: { is_open: boolean; open_hours: string },
  now = new Date()
): boolean {
  return restaurant.is_open === true && isWithinOpenHoursIST(restaurant.open_hours, now);
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeTravelMinutes(
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): number {
  const km = haversineKm(userLat, userLng, restLat, restLng);
  return Math.max(5, Math.ceil(km * 3));
}

export function computeCartHash(
  restaurantId: string,
  items: Array<{ dish_id: string; quantity: number }>,
  totalAmount: number
): string {
  const normalized = [...items]
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
    .map((i) => `${i.dish_id}:${i.quantity}`)
    .join("|");
  return crypto
    .createHash("sha256")
    .update(`${restaurantId}#${totalAmount}#${normalized}`)
    .digest("hex");
}

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export function computeOrderStatus(
  createdAt: Date,
  cancelledAt: Date | null,
  now = new Date()
): OrderStatus {
  if (cancelledAt) return "CANCELLED";
  const elapsedMinutes = (now.getTime() - createdAt.getTime()) / 60000;
  if (elapsedMinutes < 1) return "PLACED";
  if (elapsedMinutes < 3) return "ACCEPTED";
  if (elapsedMinutes < 8) return "PREPARING";
  if (elapsedMinutes < 15) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

export function canCancelOrderStatus(status: OrderStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}
