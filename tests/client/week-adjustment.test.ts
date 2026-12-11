import assert from "node:assert/strict";
import test from "node:test";
import type { WeekScheduleDay, WeekScheduleResponse } from "../../src/lib/contracts";
import { adjustmentDayName, adjustmentError, bundleNames, canAdjustWeek, movedFrom, secondaryWork, swapReceipt, unavailableCopy, undoUnavailableCopy } from "../../src/lib/client/week-adjustment";

const recovery: WeekScheduleDay = {
  date: "2026-09-09", dayName: "Wednesday", focus: "Recovery", canSwap: true, unavailableReason: null,
  movableBundle: { originDate: "2026-09-09", originDayName: "Wednesday", adjusted: false, mainBlockKey: "recovery", name: "Recovery", blocks: [{ key: "recovery", name: "Recovery", required: true }, { key: "walk", name: "Walk", required: false }] },
  anchoredBlocks: [{ key: "flexibility", name: "Flexibility", reason: "daily" }, { key: "knee_checkin_from_tuesday", name: "Knee check-in from Tuesday speed", reason: "linked_check_in" }],
};

test("day choices name the actual bundle and optional secondary work, never daily anchors", () => {
  assert.equal(adjustmentDayName(recovery), "Wednesday, Sep 9 · Recovery · Optional walk");
  assert.equal(secondaryWork(recovery), "Optional walk");
  assert.deepEqual(bundleNames(recovery), ["Recovery", "Optional walk"]);
  assert.equal(bundleNames(recovery).join(" + ").includes("Flexibility"), false);
  assert.equal(adjustmentDayName(recovery).includes("knee"), false);
});

test("a swapped-in bundle determines the row label, not its destination weekday", () => {
  const moved = { ...recovery, focus: "Upper B", movableBundle: { originDate: "2026-09-10", originDayName: "Thursday", adjusted: true, mainBlockKey: "upper_b", name: "Upper B", blocks: [{ key: "upper_b", name: "Upper B", required: true }, { key: "handstand_five", name: "Handstand", required: true }] } };
  assert.equal(adjustmentDayName(moved), "Wednesday, Sep 9 · Upper B · Handstand");
  assert.deepEqual(bundleNames(moved), ["Upper B", "Handstand"]);
});

test("disabled reasons distinguish selected, time, fixed policy, and recorded work", () => {
  assert.equal(unavailableCopy(recovery), null);
  assert.equal(unavailableCopy(recovery, recovery.date), "Selected day");
  assert.equal(unavailableCopy({ ...recovery, canSwap: false, unavailableReason: "past_or_today" }), "Today or earlier");
  assert.equal(unavailableCopy({ ...recovery, canSwap: false, unavailableReason: "bundle_started" }), "Training already started or recorded");
  assert.equal(unavailableCopy({ ...recovery, canSwap: false, unavailableReason: "day_edited" }), "This day has a one-day workout edit");
  assert.equal(unavailableCopy({ ...recovery, dayName: "Tuesday", canSwap: false, unavailableReason: "fixed_day" }), "Fixed: linked next-morning knee check");
  assert.equal(unavailableCopy({ ...recovery, dayName: "Saturday", canSwap: false, unavailableReason: "fixed_day" }), "Fixed class day");
  assert.equal(unavailableCopy({ ...recovery, canSwap: false, unavailableReason: "other_plan" }), "Follows a different plan");
});

test("a locked Undo says why", () => {
  assert.equal(undoUnavailableCopy("day_edited"), "Undo unavailable: restore the one-day workout edit first.");
  assert.equal(undoUnavailableCopy("other_plan"), "Undo unavailable: one of these days follows a different plan.");
  assert.equal(undoUnavailableCopy("bundle_started"), "Undo unavailable: training started or a date has passed.");
  assert.equal(undoUnavailableCopy("past_or_today"), "Undo unavailable: training started or a date has passed.");
});

test("receipt uses only the latest backend Undo pair and remains when Undo is locked", () => {
  const schedule: WeekScheduleResponse = { program: { id: "block-1", name: "Block 1", version: "test", startsOn: "2026-09-06", weekNumber: 1, totalWeeks: 6, isCalibration: true }, weekStart: "2026-09-06", weekEnd: "2026-09-12", today: "2026-09-07", revision: 1, days: [recovery], undo: { dates: ["2026-09-09", "2026-09-10"], canUndo: false, unavailableReason: "bundle_started" } };
  assert.equal(swapReceipt(schedule), "Wed, Sep 9 ↔ Thu, Sep 10 swapped.");
  assert.equal(swapReceipt({ ...schedule, undo: null }), null);
});

test("moved provenance preserves the original date and stays absent for anchors", () => {
  assert.equal(movedFrom({ schedule: { role: "movable_bundle", plannedDate: "2026-09-10", scheduledDate: "2026-09-09", adjusted: true } }), "Moved from Thu, Sep 10");
  assert.equal(movedFrom({ schedule: { role: "date_bound", plannedDate: "2026-09-09", scheduledDate: "2026-09-09", adjusted: false } }), null);
});

test("conflict, eligibility, and uncertain mutation results require fresh review", () => {
  assert.equal(adjustmentError(409), "This week changed. Review it again before swapping.");
  assert.equal(adjustmentError(400), "One of these days is no longer available. Choose again.");
  assert.equal(adjustmentError(500), "Could not confirm the change. Reload this week before trying again.");
  assert.equal(adjustmentError(), adjustmentError(500));
});

test("a queue plan's week offers no swaps, and says why in words", () => {
  const queueDay = (date: string): WeekScheduleDay => ({ date, dayName: "Monday", focus: "Open", canSwap: false, unavailableReason: "queue_plan", movableBundle: null, anchoredBlocks: [], queue: { status: "open", blocks: [] } });
  const schedule: WeekScheduleResponse = { program: { id: "queue", name: "Queue", version: "v1", startsOn: "2026-12-13", weekNumber: 1, totalWeeks: 8, isCalibration: false }, weekStart: "2026-12-13", weekEnd: "2026-12-19", today: "2026-12-14", revision: 0, days: [queueDay("2026-12-14"), queueDay("2026-12-15")], undo: null };
  assert.equal(canAdjustWeek(schedule), false);
  assert.equal(unavailableCopy(queueDay("2026-12-15")), "Queue plan: workouts have no fixed days");
  assert.equal(canAdjustWeek({ ...schedule, days: [recovery] }), true, "a weekly plan's week can be adjusted");
  assert.equal(canAdjustWeek({ ...schedule, days: [{ ...recovery, canSwap: false, unavailableReason: "past_or_today" }] }), true, "a weekly week with nothing left to swap still opens, as before");
});
