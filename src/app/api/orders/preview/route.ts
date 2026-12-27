import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest } from "@/lib/services/auth";
import { handleServiceError } from "@/lib/services/http";
import { previewOrder } from "@/lib/services/orders";

export async function POST(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const preview = await previewOrder(user, {
      max_total: typeof body?.max_total === "number" ? body.max_total : undefined,
      ignore_default_budget: Boolean(body?.ignore_default_budget),
    });
    return NextResponse.json(preview);
  } catch (err) {
    return handleServiceError(err);
  }
}
