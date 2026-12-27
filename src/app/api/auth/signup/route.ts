import { NextRequest, NextResponse } from "next/server";
import { Diet, signupUser, VALID_DIETS } from "@/lib/services/auth";
import { ServiceError } from "@/lib/services/guardrails";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const city = typeof body?.city === "string" ? body.city.trim() : "Bengaluru";
    const diet = (body?.diet ?? "veg") as Diet;

    if (!email || !email.includes("@")) {
      return NextResponse.json({ error: "Valid email is required" }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "Password must be at least 6 characters" },
        { status: 400 }
      );
    }
    if (!VALID_DIETS.includes(diet)) {
      return NextResponse.json(
        { error: `Invalid diet. Must be one of: ${VALID_DIETS.join(", ")}` },
        { status: 400 }
      );
    }

    const { token, user } = await signupUser({
      email,
      password,
      name: body?.name,
      city,
      address_text: body?.address_text,
      lat: typeof body?.lat === "number" ? body.lat : undefined,
      lng: typeof body?.lng === "number" ? body.lng : undefined,
      diet,
      allergens: Array.isArray(body?.allergens) ? body.allergens : [],
      default_budget:
        typeof body?.default_budget === "number" ? body.default_budget : null,
    });

    const res = NextResponse.json({ token, user }, { status: 201 });
    res.cookies.set("twiggy_token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 60,
    });
    return res;
  } catch (err: unknown) {
    if (err instanceof ServiceError) {
      return NextResponse.json(
        { error: err.message, code: err.code, details: err.details },
        { status: err.status }
      );
    }
    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === "23505") {
      return NextResponse.json({ error: "Email already registered" }, { status: 409 });
    }
    return NextResponse.json(
      { error: pgErr?.message ?? "Signup failed" },
      { status: 500 }
    );
  }
}
