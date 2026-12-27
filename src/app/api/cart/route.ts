import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { addToCart, viewCart } from "@/lib/services/cart";
import { handleServiceError } from "@/lib/services/http";

export async function GET(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const cart = await viewCart(user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleServiceError(err);
  }
}

export async function POST(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const dish_id = typeof body?.dish_id === "string" ? body.dish_id.trim() : "";
    const quantity = typeof body?.quantity === "number" ? body.quantity : Number(body?.quantity);
    if (!dish_id || !Number.isFinite(quantity)) {
      return NextResponse.json(
        { error: "dish_id and numeric quantity are required" },
        { status: 400 }
      );
    }
    const cart = await addToCart(user, {
      dish_id,
      quantity,
      ignore_default_budget: Boolean(body?.ignore_default_budget),
    });
    return NextResponse.json(cart);
  } catch (err) {
    return handleServiceError(err);
  }
}
