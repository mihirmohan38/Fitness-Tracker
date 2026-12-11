import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { PrescriptionValidationError, WorkoutConflictError } from "./session-prescription";
import { DayWorkoutValidationError } from "./day-prescription";
import { PlanValidationError } from "./plan-validation";

export class StaleWeekError extends Error {
  constructor() {
    super("This week changed. Review it again before swapping.");
    this.name = "StaleWeekError";
  }
}

/** The profile has no plan yet. Not a failure: the app shows an empty state for it. */
export class NoActiveProgramError extends Error {
  readonly code = "NO_PROGRAM";

  constructor() {
    super("No active training program. A plan has to be saved for this profile before training can be shown.");
    this.name = "NoActiveProgramError";
  }
}

/**
 * The date has no stored day and comes before the active plan starts, for
 * example after saving a plan that starts next week. Not a failure: the app
 * shows a calm empty state for it.
 */
export class BeforeProgramStartError extends Error {
  readonly code = "BEFORE_PROGRAM_START";

  constructor() {
    super("Date is before the active program starts.");
    this.name = "BeforeProgramStartError";
  }
}

/** A request body declared larger than the route accepts; refused before it is read. */
export class PayloadTooLargeError extends Error {
  readonly code = "PAYLOAD_TOO_LARGE";

  constructor(limitBytes: number) {
    super(`The request body is too large (the limit is ${Math.round(limitBytes / 1_048_576)} MB).`);
    this.name = "PayloadTooLargeError";
  }
}

/** A published plan is immutable: the same id cannot be saved again with different content. */
export class PlanConflictError extends Error {
  readonly code = "PLAN_CONFLICT";

  constructor(id: string) {
    super(`A different plan is already saved as "${id}". Published plans are never rewritten; save the change under a new id.`);
    this.name = "PlanConflictError";
  }
}

/** A daily-numbers write for a date too far from the profile's today. */
export class DateOutOfRangeError extends Error {
  readonly code = "DATE_OUT_OF_RANGE";

  constructor(message = "The date must be no more than 1 day after today and no more than 400 days before it.") {
    super(message);
    this.name = "DateOutOfRangeError";
  }
}

export class StaleDayError extends Error {
  readonly code = "STALE_DAY";

  constructor() {
    super("This day changed. Review it again before editing.");
    this.name = "StaleDayError";
  }
}

const BAD_REQUEST_PATTERNS = [
  /(?:query parameter|input|field).+required/i,
  /\brequires?\b/i,
  /must be/i,
  /only future/i,
  /past (?:training )?(?:days?|dates?) cannot be changed/i,
  /before the active program starts/i,
  /outside the active .+ range/i,
  /not prescribed/i,
  /already started or recorded/i,
  /no longer available/i,
  /one-day workout edit/i,
  /cannot be swapped/i,
  /choose (?:again|two different dates)/i,
  /there is no swap available/i,
  /undo is no longer available/i,
];

// Matched by name and code rather than instanceof: current-user imports the
// repository, which imports this module, so importing the classes here would be circular.
function isAuthError(error: unknown, code: "UNAUTHENTICATED" | "NOT_INVITED"): error is Error {
  return error instanceof Error && (error.name === "UnauthenticatedError" || error.name === "NotInvitedError") && errorCode(error) === code;
}

function errorCode(error: Error) {
  const code = (error as Error & { code?: unknown }).code;
  return typeof code === "string" ? code : "";
}

function operationalStatus(error: Error): { status: number; code: string; message: string } | null {
  const code = errorCode(error);
  const detail = `${error.name} ${code} ${error.message}`;
  if (/timeout|timed out|ETIMEDOUT/i.test(detail)) {
    return { status: 504, code: "DATABASE_TIMEOUT", message: "The database timed out. Try again." };
  }
  if (/ECONNREFUSED|ECONNRESET|ENETUNREACH|EHOSTUNREACH|57P0[123]|connection (?:closed|ended|refused)|DATABASE_URL is (?:required|missing)/i.test(detail)) {
    return { status: 503, code: "SERVICE_UNAVAILABLE", message: "The service is temporarily unavailable. Try again." };
  }
  return null;
}

export function apiError(error: unknown): NextResponse {
  if (isAuthError(error, "UNAUTHENTICATED")) return NextResponse.json({ error: { code: "UNAUTHENTICATED", message: error.message } }, { status: 401 });
  if (isAuthError(error, "NOT_INVITED")) return NextResponse.json({ error: { code: "NOT_INVITED", message: error.message } }, { status: 403 });
  if (error instanceof WorkoutConflictError) return NextResponse.json({ error: { code: error.code, message: error.message, ...(error.slotId ? { slotId: error.slotId } : {}) } }, { status: 409 });
  if (error instanceof PrescriptionValidationError) return NextResponse.json({ error: { code: "INVALID_PRESCRIPTION", message: error.message } }, { status: 400 });
  if (error instanceof DayWorkoutValidationError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 400 });
  if (error instanceof PlanValidationError) return NextResponse.json({ error: { code: error.code, message: error.message, issues: error.issues } }, { status: 400 });
  if (error instanceof PlanConflictError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409 });
  if (error instanceof NoActiveProgramError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404 });
  if (error instanceof BeforeProgramStartError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 404 });
  if (error instanceof DateOutOfRangeError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 400 });
  if (error instanceof PayloadTooLargeError) return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 413 });
  if (error instanceof ZodError) {
    return NextResponse.json({ error: { code: "INVALID_INPUT", message: "Request input is invalid.", issues: error.issues } }, { status: 400 });
  }
  if (error instanceof SyntaxError) {
    return NextResponse.json({ error: { code: "INVALID_JSON", message: "Request body is not valid JSON." } }, { status: 400 });
  }
  if (error instanceof StaleWeekError) {
    return NextResponse.json({ error: { code: "STALE_WEEK", message: error.message } }, { status: 409 });
  }
  if (error instanceof StaleDayError) {
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: 409 });
  }
  if (error instanceof Error) {
    const operational = operationalStatus(error);
    if (operational) return NextResponse.json({ error: { code: operational.code, message: operational.message } }, { status: operational.status });
    if (/not found/i.test(error.message)) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: error.message } }, { status: 404 });
    }
    if (/week changed while saving/i.test(error.message)) {
      return NextResponse.json({ error: { code: "CONFLICT", message: error.message } }, { status: 409 });
    }
    if (BAD_REQUEST_PATTERNS.some((pattern) => pattern.test(error.message))) {
      return NextResponse.json({ error: { code: "BAD_REQUEST", message: error.message } }, { status: 400 });
    }
  }
  console.error("Unhandled API error", error);
  return NextResponse.json({ error: { code: "INTERNAL_ERROR", message: "The server could not complete the request. Try again." } }, { status: 500 });
}
