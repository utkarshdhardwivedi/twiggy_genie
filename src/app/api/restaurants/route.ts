import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { getMenu, searchRestaurants } from "@/lib/services/catalog";
import { handleServiceError } from "@/lib/services/http";

export async function GET(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const sp = req.nextUrl.searchParams;
    const id = sp.get("id");
    if (id) {
      const data = await getMenu(user, {
        restaurant_id: id,
        safe_only: sp.get("safe_only") === "1",
        max_price: sp.get("max_price") ? Number(sp.get("max_price")) : undefined,
        max_spice: sp.get("max_spice") ? Number(sp.get("max_spice")) : undefined,
        query: sp.get("query") ?? undefined,
      });
      return NextResponse.json(data);
    }

    const data = await searchRestaurants(user, {
      city: sp.get("city") ?? undefined,
      query: sp.get("query") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      veg_only: sp.get("veg_only") === "1",
      max_price_band: sp.get("max_price_band") ? Number(sp.get("max_price_band")) : undefined,
      min_rating: sp.get("min_rating") ? Number(sp.get("min_rating")) : undefined,
      max_eta_minutes: sp.get("max_eta_minutes")
        ? Number(sp.get("max_eta_minutes"))
        : undefined,
      open_now: sp.get("open_now") === "1",
    });
    return NextResponse.json(data);
  } catch (err) {
    return handleServiceError(err);
  }
}
