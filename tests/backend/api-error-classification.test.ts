import assert from "node:assert/strict";
import test from "node:test";

import { z } from "zod";
import { apiError, BeforeProgramStartError, StaleDayError, StaleWeekError } from "../../src/lib/server/api";

async function response(error: unknown) {
  const result = apiError(error);
  return { status: result.status, body: await result.json() as { error: { code: string; message: string } } };
}

test("apiError keeps validation and domain failures in the 4xx range", async () => {
  const parsed = z.object({ date: z.string() }).safeParse({});
  assert.equal(parsed.success, false);
  if (parsed.success) return;

  assert.deepEqual(await response(parsed.error), {
    status: 400,
    body: { error: { code: "INVALID_INPUT", message: "Request input is invalid.", issues: parsed.error.issues } },
  });
  assert.deepEqual(await response(new SyntaxError("Unexpected token")), {
    status: 400,
    body: { error: { code: "INVALID_JSON", message: "Request body is not valid JSON." } },
  });
  assert.deepEqual(await response(new Error("A date query parameter is required.")), {
    status: 400,
    body: { error: { code: "BAD_REQUEST", message: "A date query parameter is required." } },
  });
  assert.deepEqual(await response(new Error("Date is before the active program starts.")), {
    status: 400,
    body: { error: { code: "BAD_REQUEST", message: "Date is before the active program starts." } },
  });
  assert.deepEqual(await response(new Error("Block not found.")), {
    status: 404,
    body: { error: { code: "NOT_FOUND", message: "Block not found." } },
  });
  assert.deepEqual(await response(new Error("Past training days cannot be changed.")), {
    status: 400,
    body: { error: { code: "BAD_REQUEST", message: "Past training days cannot be changed." } },
  });
  assert.deepEqual(await response(new StaleWeekError()), {
    status: 409,
    body: { error: { code: "STALE_WEEK", message: "This week changed. Review it again before swapping." } },
  });
  assert.deepEqual(await response(new StaleDayError()), {
    status: 409,
    body: { error: { code: "STALE_DAY", message: "This day changed. Review it again before editing." } },
  });
  assert.deepEqual(await response(new BeforeProgramStartError()), {
    status: 404,
    body: { error: { code: "BEFORE_PROGRAM_START", message: "Date is before the active program starts." } },
  });
});

test("apiError maps database timeouts and connection failures to structured 5xx responses", async () => {
  const timeout = Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" });
  assert.deepEqual(await response(timeout), {
    status: 504,
    body: { error: { code: "DATABASE_TIMEOUT", message: "The database timed out. Try again." } },
  });

  const disconnected = Object.assign(new Error("socket closed"), { code: "ECONNRESET" });
  assert.deepEqual(await response(disconnected), {
    status: 503,
    body: { error: { code: "SERVICE_UNAVAILABLE", message: "The service is temporarily unavailable. Try again." } },
  });
});

test("apiError treats unknown failures as internal and does not expose their details", async () => {
  const originalConsoleError = console.error;
  const logged: unknown[][] = [];
  console.error = (...values: unknown[]) => { logged.push(values); };
  try {
    assert.deepEqual(await response(new Error('relation "days" does not exist')), {
      status: 500,
      body: { error: { code: "INTERNAL_ERROR", message: "The server could not complete the request. Try again." } },
    });
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(logged.length, 1);
});
