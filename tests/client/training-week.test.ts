import assert from "node:assert/strict";
import test from "node:test";

import { adjacentTrainingWeek, trainingWeek } from "@/lib/client/training-week";

test("training week follows dates beyond the nominal program end", () => {
  const week = trainingWeek("2026-10-19", "2026-09-06");

  assert.equal(week.index, 6);
  assert.equal(week.dates[0], "2026-10-18");
  assert.equal(week.dates[6], "2026-10-24");
  assert.equal(adjacentTrainingWeek("2026-10-19", "2026-09-06", 1), "2026-10-26");
  assert.equal(adjacentTrainingWeek("2026-10-19", "2026-09-06", -1), "2026-10-12");
});

test("training week still refuses to navigate before the program start", () => {
  const week = trainingWeek("2026-08-31", "2026-09-06");

  assert.equal(week.index, 0);
  assert.equal(week.dates[0], "2026-09-06");
  assert.equal(adjacentTrainingWeek("2026-09-06", "2026-09-06", -1), "2026-09-06");
});
