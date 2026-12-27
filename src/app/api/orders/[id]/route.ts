import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { handleServiceError } from "@/lib/services/http";
import { trackOrder } from "@/lib/services/orders";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const { id } = await context.params;
    const order = await trackOrder(user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleServiceError(err);
  }
}
