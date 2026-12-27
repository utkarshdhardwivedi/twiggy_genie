import { NextRequest, NextResponse } from "next/server";
import {
  authenticateRequest,
  Diet,
  updateUserProfile,
  VALID_DIETS,
} from "@/lib/services/auth";

export async function GET(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user });
}

export async function PATCH(req: NextRequest) {
  const user = await authenticateRequest(req);
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    if (body?.diet !== undefined && !VALID_DIETS.includes(body.diet as Diet)) {
      return NextResponse.json(
        { error: `Invalid diet. Must be one of: ${VALID_DIETS.join(", ")}` },
        { status: 400 }
      );
    }

    const updated = await updateUserProfile(user.id, {
      name: typeof body?.name === "string" ? body.name : undefined,
      city: typeof body?.city === "string" ? body.city : undefined,
      address_text: typeof body?.address_text === "string" ? body.address_text : undefined,
      lat: typeof body?.lat === "number" ? body.lat : undefined,
      lng: typeof body?.lng === "number" ? body.lng : undefined,
      diet: body?.diet as Diet | undefined,
      allergens: Array.isArray(body?.allergens) ? body.allergens : undefined,
      default_budget:
        body?.default_budget === null
          ? null
          : typeof body?.default_budget === "number"
            ? body.default_budget
            : undefined,
    });

    return NextResponse.json({ user: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update profile";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
