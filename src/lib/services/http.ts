import { NextResponse } from "next/server";
import { ServiceError } from "./guardrails";

export function handleServiceError(err: unknown) {
  if (err instanceof ServiceError) {
    return NextResponse.json(
      { error: err.message, code: err.code, details: err.details },
      { status: err.status }
    );
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json({ error: message, code: "INTERNAL_ERROR" }, { status: 500 });
}
