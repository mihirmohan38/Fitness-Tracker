import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { adjustWeek, existingDates, getBlock, getExport, getHistory, getToday, getWeekSchedule, mutateBlock, mutateDayWorkouts, writeActivity, writeSet } from "@/lib/server/training-data";
import { StaleWeekError } from "@/lib/server/api";
import { expandedMapping, parseWeekMapping } from "@/lib/week-schedule";

const WEEK = "2026-09-06";
const TODAY = "2026-09-07";

describe("bounded week adjustments", () => {
  let db: TrainingDatabase;

  beforeEach(() => {
    db = createDatabase(":memory:");
    migrate(db);
    migrate(db);
    seed(db);
  });

  afterEach(() => closeDatabase(db));

  test("identity GET is read-only and exposes five explicit movable slots", () => {
    const schedule = getWeekSchedule(WEEK, db, TODAY);
    assert.equal(schedule.revision, 0);
    assert.equal(schedule.undo, null);
    assert.deepEqual(existingDates(WEEK, "2026-09-12", db), []);
    assert.deepEqual(schedule.days.filter((day) => day.movableBundle).map((day) => day.dayName), ["Sunday", "Monday", "Wednesday", "Thursday", "Friday"]);
    assert.equal(schedule.days[2].unavailableReason, "fixed_day");
    assert.equal(schedule.days[6].unavailableReason, "fixed_day");
    assert.equal(schedule.days[2].focus, "Speed intervals");
    assert.equal(schedule.days[6].focus, "Boxing class");
    assert.deepEqual(getHistory({}, db).days, []);
  });

  test("swaps Wed and Thu bundles while preserving date-bound IDs and provenance", () => {
    const beforeWed = getToday("2026-09-09", db);
    const beforeThu = getToday("2026-09-10", db);
    const oldMovableIds = [beforeWed.mainBlock!.id, beforeWed.optionalBlocks[0].id, beforeThu.mainBlock!.id, beforeThu.laterBlocks.find((block) => block.blockKey === "handstand_five")!.id];
    const wedFlexId = beforeWed.laterBlocks.find((block) => block.blockKey === "flexibility")!.id;
    const kneeId = beforeWed.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")!.id;
    const thuFlexId = beforeThu.laterBlocks.find((block) => block.blockKey === "flexibility")!.id;

    const result = adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY);
    assert.equal(result.schedule.revision, 1);
    assert.deepEqual(result.changedDates, ["2026-09-09", "2026-09-10"]);
    assert.deepEqual(result.schedule.undo?.dates, ["2026-09-09", "2026-09-10"]);

    const wed = getToday("2026-09-09", db);
    assert.equal(wed.mainBlock?.blockKey, "upper_b");
    assert.deepEqual(wed.laterBlocks.map((block) => block.blockKey), ["handstand_five", "knee_checkin_from_tuesday", "flexibility"]);
    assert.equal(wed.mainBlock?.schedule.plannedDate, "2026-09-10");
    assert.equal(wed.mainBlock?.schedule.scheduledDate, "2026-09-09");
    assert.equal(wed.mainBlock?.schedule.adjusted, true);
    assert.equal(wed.laterBlocks.find((block) => block.blockKey === "flexibility")!.id, wedFlexId);
    assert.equal(wed.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")!.id, kneeId);

    const thu = getToday("2026-09-10", db);
    assert.equal(thu.mainBlock?.blockKey, "recovery");
    assert.deepEqual(thu.optionalBlocks.map((block) => block.blockKey), ["walk"]);
    assert.equal(thu.laterBlocks.find((block) => block.blockKey === "flexibility")!.id, thuFlexId);
    for (const id of oldMovableIds) assert.throws(() => getBlock(id, db), /not found/);
    assert.deepEqual(getHistory({}, db).days, []);

    const exported = getExport(db);
    assert.equal(exported.weekAdjustments[0].weekStart, WEEK);
    assert.equal(exported.weekAdjustments[0].revision, 1);
    const exportedUpper = exported.days.find((day) => day.date === "2026-09-09")!.blocks.find((block) => block.blockKey === "upper_b")!;
    assert.equal(exportedUpper.schedule.plannedDate, "2026-09-10");
  });

  test("Undo restores once with fresh block IDs and rejects a stale revision", () => {
    const swapped = adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY);
    const movedId = getToday("2026-09-09", db).mainBlock!.id;
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-11", expectedRevision: 0 }, db, TODAY), StaleWeekError);
    const undone = adjustWeek({ action: "undo", weekStart: WEEK, expectedRevision: swapped.schedule.revision }, db, TODAY);
    assert.equal(undone.schedule.revision, 2);
    assert.equal(undone.schedule.undo, null);
    assert.equal(getToday("2026-09-09", db).mainBlock?.blockKey, "recovery");
    assert.throws(() => getBlock(movedId, db), /not found/);
    assert.throws(() => adjustWeek({ action: "undo", weekStart: WEEK, expectedRevision: 2 }, db, TODAY), /no swap available/);
  });

  test("rejects fixed, past, malformed, cross-week and evidence-locked swaps", () => {
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-08", toDate: "2026-09-09", expectedRevision: 0 }, db, TODAY), /fixed/);
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-12", toDate: "2026-09-09", expectedRevision: 0 }, db, TODAY), /fixed/);
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-07", toDate: "2026-09-09", expectedRevision: 0 }, db, TODAY), /future/);
    assert.throws(() => getWeekSchedule("2026-09-31", db, TODAY), /YYYY-MM-DD/);
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-17", expectedRevision: 0 }, db, TODAY), /selected program week/);

    const friday = getToday("2026-09-11", db);
    const optional = friday.optionalBlocks.find((block) => block.blockKey === "optional_handstand")!;
    writeActivity({ blockId: optional.id, activityKey: "handstand", status: "in_progress", completed: false }, db);
    assert.equal(getWeekSchedule(WEEK, db, TODAY).days.find((day) => day.date === "2026-09-11")!.unavailableReason, "bundle_started");
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-11", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY), /no longer available/);
  });

  test("date-bound knee evidence does not lock Wednesday, while a set locks its movable bundle", () => {
    const wed = getToday("2026-09-09", db);
    const knee = wed.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")!;
    writeActivity({ blockId: knee.id, activityKey: "knee_next_morning", status: "complete", details: { severity: 1 }, completed: true }, db);
    assert.equal(getWeekSchedule(WEEK, db, TODAY).days.find((day) => day.date === "2026-09-09")!.canSwap, true);
    adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY);
    assert.equal(getBlock(knee.id, db).block.schedule.plannedDate, "2026-09-09");

    const upper = getToday("2026-09-09", db).mainBlock!;
    writeSet({ blockId: upper.id, exerciseKey: "incline_dumbbell_press", setNumber: 1, loadMode: "external_weight", loadValue: 20, loadUnit: "kg", reps: 8, completed: true }, db);
    assert.equal(getWeekSchedule(WEEK, db, TODAY).undo?.canUndo, false);
    assert.throws(() => adjustWeek({ action: "undo", weekStart: WEEK, expectedRevision: 1 }, db, TODAY), /training started or was recorded/);
  });

  test("an active one-day workout edit locks week swaps until it is removed", () => {
    const edited = mutateDayWorkouts("2026-09-09", { expectedRevision: 0, operation: { type: "add", workoutKey: "upper_a" } }, db, TODAY);
    const added = edited.optionalBlocks.find((block) => block.blockKey === "upper_a")!;
    const day = getWeekSchedule(WEEK, db, TODAY).days.find((item) => item.date === "2026-09-09")!;
    assert.equal(day.canSwap, false);
    assert.equal(day.unavailableReason, "day_edited");
    assert.throws(() => adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY), /one-day workout edit/);

    const restored = mutateDayWorkouts("2026-09-09", { expectedRevision: 1, operation: { type: "remove_added", slotId: added.daySlotId } }, db, TODAY);
    assert.equal(restored.dayWorkoutPrescription, null);
    assert.equal(getWeekSchedule(WEEK, db, TODAY).days.find((item) => item.date === "2026-09-09")!.canSwap, true);
    assert.equal(adjustWeek({ action: "swap", weekStart: WEEK, fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }, db, TODAY).schedule.revision, 1);
  });

  test("pins a moved Lower variant and advances only after completion", () => {
    const weekTwo = "2026-09-13";
    const swap = adjustWeek({ action: "swap", weekStart: weekTwo, fromDate: "2026-09-13", toDate: "2026-09-14", expectedRevision: 0 }, db, TODAY);
    const lowerDay = swap.schedule.days.find((day) => day.date === "2026-09-14")!;
    assert.equal(lowerDay.movableBundle?.mainBlockKey, "lower_a");
    const lower = getToday("2026-09-14", db).mainBlock!;
    assert.equal(lower.blockKey, "lower_a");
    assert.equal(lower.schedule.plannedDate, "2026-09-13");
    mutateBlock(lower.id, { action: "partial" }, db);
    assert.equal(getToday("2026-09-20", db).mainBlock?.blockKey, "lower_a");

    const separate = createDatabase(":memory:");
    try {
      migrate(separate); seed(separate);
      adjustWeek({ action: "swap", weekStart: weekTwo, fromDate: "2026-09-13", toDate: "2026-09-14", expectedRevision: 0 }, separate, TODAY);
      mutateBlock(getToday("2026-09-14", separate).mainBlock!.id, { action: "complete" }, separate);
      assert.equal(getToday("2026-09-20", separate).mainBlock?.blockKey, "lower_b");
    } finally { closeDatabase(separate); }
  });

  test("mapping parser rejects duplicates and retains a pinned identity Lower", () => {
    assert.throws(() => parseWeekMapping({ "2026-09-09": { originDate: "2026-09-10" } }, WEEK), /invalid/);
    const mapping = parseWeekMapping({ "2026-09-06": { originDate: "2026-09-06", lowerVariant: "lower_b" } }, WEEK);
    assert.equal(expandedMapping(WEEK, mapping)["2026-09-06"].lowerVariant, "lower_b");
  });
});
