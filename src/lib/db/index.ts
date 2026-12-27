import { Pool } from "pg";

declare global {
  // eslint-disable-next-line no-var
  var __twiggyPgPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }

  const isLocal =
    connectionString.includes("localhost") ||
    connectionString.includes("127.0.0.1");

  return new Pool({
    connectionString,
    max: 5,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
}

export function getPool(): Pool {
  if (!globalThis.__twiggyPgPool) {
    globalThis.__twiggyPgPool = createPool();
  }
  return globalThis.__twiggyPgPool;
}

export async function checkDbHealth(): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!process.env.DATABASE_URL) {
    return { ok: false, error: "DATABASE_URL is not configured" };
  }
  try {
    const pool = getPool();
    await pool.query("SELECT 1");
    return { ok: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown database error";
    return { ok: false, error: message };
  }
}
