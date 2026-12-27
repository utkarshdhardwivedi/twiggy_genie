import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { handleServiceError } from "@/lib/services/http";
import { listOrders } from "@/lib/services/orders";

export async function GET(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const orders = await listOrders(user);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleServiceError(err);
  }
}
