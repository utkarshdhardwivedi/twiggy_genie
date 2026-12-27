import { NextResponse } from "next/server";
import { checkDbHealth } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = await checkDbHealth();
  if (!db.ok) {
    return NextResponse.json(
      { ok: false, db: "disconnected", error: db.error },
      { status: 503 }
    );
  }

  return NextResponse.json({
    ok: true,
    db: "connected",
    timestamp: new Date().toISOString(),
  });
}
