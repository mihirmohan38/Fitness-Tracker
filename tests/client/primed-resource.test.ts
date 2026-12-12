import assert from "node:assert/strict";
import test from "node:test";

import { createPrimedResources, PRIMED_RESOURCE_TTL_MS } from "../../src/lib/client/primed-resources";

test("a primed response is served for its own URL until it is consumed", () => {
  const store = createPrimedResources(() => 1_000);
  store.prime("/api/today?date=2026-12-12", { date: "2026-12-12" });

  assert.deepEqual(store.peek("/api/today?date=2026-12-12"), { date: "2026-12-12" });
  assert.deepEqual(store.peek("/api/today?date=2026-12-12"), { date: "2026-12-12" }, "peeking twice serves it twice, as a development double render does");
  assert.equal(store.peek("/api/today?date=2026-12-13"), undefined);

  store.consume("/api/today?date=2026-12-12");
  assert.equal(store.peek("/api/today?date=2026-12-12"), undefined);
});

test("a primed response expires, so an abandoned handoff never shows old data later", () => {
  let now = 1_000;
  const store = createPrimedResources(() => now);
  store.prime("/api/today?date=2026-12-12", { date: "2026-12-12" });

  now += PRIMED_RESOURCE_TTL_MS;
  assert.deepEqual(store.peek("/api/today?date=2026-12-12"), { date: "2026-12-12" });
  now += 1;
  assert.equal(store.peek("/api/today?date=2026-12-12"), undefined);
});

test("priming again replaces the earlier response", () => {
  const store = createPrimedResources(() => 1_000);
  store.prime("/api/today?date=2026-12-12", { status: "partial" });
  store.prime("/api/today?date=2026-12-12", { status: "complete" });
  assert.deepEqual(store.peek("/api/today?date=2026-12-12"), { status: "complete" });
});
