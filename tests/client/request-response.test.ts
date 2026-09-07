import assert from "node:assert/strict";
import test from "node:test";

import { RequestError, request } from "../../src/lib/client/api";

async function withFetch(response: Response, run: () => Promise<void>) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => response) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("request returns a JSON success response", async () => {
  await withFetch(Response.json({ value: 42 }), async () => {
    assert.deepEqual(await request<{ value: number }>("/api/value"), { value: 42 });
  });
});
test("request preserves a structured API error", async () => {
  await withFetch(Response.json({ error: { code: "STALE_WEEK", message: "Review this week again." } }, { status: 409 }), async () => {
    await assert.rejects(
      request("/api/week-adjustments"),
      (error: unknown) => error instanceof RequestError
        && error.status === 409
        && error.code === "STALE_WEEK"
        && error.message === "Review this week again.",
    );
  });
});

test("request converts a non-JSON gateway timeout into a useful error", async () => {
  await withFetch(new Response("An error occurred with your deployment", { status: 504 }), async () => {
    await assert.rejects(
      request("/api/today"),
      (error: unknown) => error instanceof RequestError
        && error.status === 504
        && error.message === "The server timed out. Try again."
        && !error.message.includes("Unexpected token"),
    );
  });
});

test("request handles an empty service error without attempting JSON parsing", async () => {
  await withFetch(new Response(null, { status: 503 }), async () => {
    await assert.rejects(
      request("/api/program"),
      (error: unknown) => error instanceof RequestError
        && error.status === 503
        && error.message === "The service is temporarily unavailable. Try again.",
    );
  });
});

test("request rejects a malformed success response as a protocol error", async () => {
  await withFetch(new Response("not json", { status: 200 }), async () => {
    await assert.rejects(
      request("/api/today"),
      (error: unknown) => error instanceof RequestError
        && error.status === 502
        && error.code === "INVALID_RESPONSE",
    );
  });
});
