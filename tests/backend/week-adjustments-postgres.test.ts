import assert from "node:assert/strict";
import test from "node:test";

import * as data from "../../src/lib/server/production-data";

const TEST_USER_ID = "00000000-0000-4000-8000-000000000001";
const databaseUrl = process.env.TRAINING_LOG_POSTGRES_TEST_URL;

test("direct Postgres preserves week-adjustment invariants", { skip: !databaseUrl }, async () => {
  process.env.DATABASE_URL = databaseUrl;
  process.env.TRAINING_LOG_TEST_TODAY = "2026-09-07";
  const identity = await data.getWeekSchedule(TEST_USER_ID, "2026-09-06");
  assert.equal(identity.revision, 0);
  assert.equal(identity.days.filter((day) => day.movableBundle).length, 5);

  const wedBefore = await data.getToday(TEST_USER_ID, "2026-09-09");
  const thuBefore = await data.getToday(TEST_USER_ID, "2026-09-10");
  const oldUpper = thuBefore.mainBlock!.id;
  const knee = wedBefore.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")!;
  const flexibility = wedBefore.laterBlocks.find((block) => block.blockKey === "flexibility")!;

  const swapped = await data.adjustWeek(TEST_USER_ID, { action: "swap", weekStart: "2026-09-06", fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 });
  assert.equal(swapped.schedule.revision, 1);
  const wed = await data.getToday(TEST_USER_ID, "2026-09-09");
  assert.equal(wed.mainBlock?.blockKey, "upper_b");
  assert.equal(wed.mainBlock?.schedule.plannedDate, "2026-09-10");
  assert.equal(wed.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")?.id, knee.id);
  assert.equal(wed.laterBlocks.find((block) => block.blockKey === "flexibility")?.id, flexibility.id);
  await assert.rejects(data.getBlock(TEST_USER_ID, oldUpper), /not found/);
  await assert.rejects(data.adjustWeek(TEST_USER_ID, { action: "swap", weekStart: "2026-09-06", fromDate: "2026-09-09", toDate: "2026-09-11", expectedRevision: 0 }), /changed/);

  const undone = await data.adjustWeek(TEST_USER_ID, { action: "undo", weekStart: "2026-09-06", expectedRevision: 1 });
  assert.equal(undone.schedule.revision, 2);
  assert.equal(undone.schedule.undo, null);
  assert.equal((await data.getToday(TEST_USER_ID, "2026-09-09")).mainBlock?.blockKey, "recovery");

  const exported = await data.getExport(TEST_USER_ID);
  assert.equal(exported.weekAdjustments[0].weekStart, "2026-09-06");
  assert.equal(exported.weekAdjustments[0].revision, 2);
});
