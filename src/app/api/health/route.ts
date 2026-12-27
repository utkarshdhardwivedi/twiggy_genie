import { NextRequest, NextResponse } from "next/server";
import { checkDbHealth, getPool } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const db = await checkDbHealth();
  if (!db.ok) {
    return NextResponse.json(
      { ok: false, db: "disconnected", error: db.error },
      { status: 503 }
    );
  }

  const includeCounts = req.nextUrl.searchParams.get("counts") === "1";
  if (includeCounts) {
    try {
      const pool = getPool();
      const [rRes, dRes] = await Promise.all([
        pool.query("SELECT COUNT(*)::int AS count FROM restaurants"),
        pool.query("SELECT COUNT(*)::int AS count FROM dishes"),
      ]);
      return NextResponse.json({
        ok: true,
        db: "connected",
        restaurants: rRes.rows[0].count,
        dishes: dRes.rows[0].count,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Count query failed";
      return NextResponse.json(
        { ok: false, db: "connected", error: message },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({
    ok: true,
    db: "connected",
    timestamp: new Date().toISOString(),
  });
}
