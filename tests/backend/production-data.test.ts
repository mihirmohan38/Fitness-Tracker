import assert from "node:assert/strict";
import test from "node:test";

import { textDate } from "@/lib/server/production-data";

test("formats a Postgres date hydrated as a Date object", () => {
  assert.equal(textDate(new Date("2026-09-07T00:00:00.000Z")), "2026-09-07");
});

test("preserves a Postgres date hydrated as an ISO string", () => {
  assert.equal(textDate("2026-09-07"), "2026-09-07");
});
