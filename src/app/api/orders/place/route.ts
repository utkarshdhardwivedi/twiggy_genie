import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { handleServiceError } from "@/lib/services/http";
import { placeOrder } from "@/lib/services/orders";

export async function POST(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json();
    const order = await placeOrder(user, {
      confirmation_id: typeof body?.confirmation_id === "string" ? body.confirmation_id : "",
      delivery_address:
        typeof body?.delivery_address === "string" ? body.delivery_address : undefined,
    });
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleServiceError(err);
  }
}
