import { NextRequest, NextResponse } from "next/server";
import { createEvalUserAndToken, Diet, VALID_DIETS } from "@/lib/services/auth";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const diet = body?.diet as Diet;
    const allergens = Array.isArray(body?.allergens) ? body.allergens : [];
    const city = typeof body?.city === "string" ? body.city.trim() : "";
    const budget = body?.budget;

    if (!VALID_DIETS.includes(diet)) {
      return NextResponse.json(
        { error: `Invalid diet. Must be one of: ${VALID_DIETS.join(", ")}` },
        { status: 400 }
      );
    }

    if (!city) {
      return NextResponse.json({ error: "city is required" }, { status: 400 });
    }

    if (!allergens.every((a: unknown) => typeof a === "string")) {
      return NextResponse.json(
        { error: "allergens must be an array of strings" },
        { status: 400 }
      );
    }

    const { token } = await createEvalUserAndToken({
      diet,
      allergens,
      city,
      budget: typeof budget === "number" ? budget : undefined,
    });

    return NextResponse.json({ token });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create eval token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
