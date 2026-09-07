import { NextResponse } from "next/server";
import { ZodError } from "zod";

export function apiError(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Request input is invalid.", issues: error.issues } }, { status: 400 });
  }
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  const status = /not found/i.test(message) ? 404 : 400;
  return NextResponse.json({ error: { code: status === 404 ? "NOT_FOUND" : "BAD_REQUEST", message } }, { status });
}
