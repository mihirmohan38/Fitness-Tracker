import assert from "node:assert/strict";
import test from "node:test";

import { todayIn, weekRange } from "@/lib/client/format";

// 2026-12-14 02:00 in Singapore is still 2026-12-13 in Chicago.
const instant = new Date("2026-12-13T18:00:00Z");

test("today is the browser clock's date in the plan's time zone", () => {
  assert.equal(todayIn("Asia/Singapore", instant), "2026-12-14");
  assert.equal(todayIn("America/Chicago", instant), "2026-12-13");
});

test("today falls back to Chicago for a missing, empty or unknown time zone", () => {
  assert.equal(todayIn(undefined, instant), "2026-12-13");
  assert.equal(todayIn("", instant), "2026-12-13");
  assert.equal(todayIn("Not/AZone", instant), "2026-12-13");
});

test("today reads the clock at call time when no instant is given", () => {
  const expected = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  assert.equal(todayIn("Asia/Singapore"), expected);
});

test("the week range is the Sunday-to-Saturday week holding the given date", () => {
  assert.deepEqual(weekRange("2026-09-07"), { from: "2026-09-06", to: "2026-09-12" });
  assert.deepEqual(weekRange("2026-09-06"), { from: "2026-09-06", to: "2026-09-12" });
});
