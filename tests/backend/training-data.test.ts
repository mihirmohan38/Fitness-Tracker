import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { getExport, getHistory, getToday, getWeeklyReport, mutateBlock, writeActivity, writeSet } from "@/lib/server/training-data";

describe("Block 1 data and evidence contracts", () => {
  let db: TrainingDatabase;

  beforeEach(() => {
    db = createDatabase(":memory:");
    migrate(db);
    seed(db);
  });

  afterEach(() => closeDatabase(db));

  test("starts week 1 on the current Monday in calibration", () => {
    const today = getToday("2026-09-07", db);
    assert.equal(today.dayName, "Monday");
    assert.equal(today.program.startsOn, "2026-09-06");
    assert.equal(today.program.weekNumber, 1);
    assert.equal(today.program.isCalibration, true);
    assert.equal(today.mainBlock?.blockKey, "upper_a");
    assert.deepEqual(today.laterBlocks.map((block) => block.blockKey), ["handstand_five", "flexibility"]);
    assert.equal(today.progress.requiredTotal, 3);
  });

  test("continues the active regimen after its nominal program end", () => {
    const today = getToday("2026-11-30", db);

    assert.equal(today.dayName, "Monday");
    assert.equal(today.program.weekNumber, 13);
    assert.equal(today.program.totalWeeks, 12);
    assert.equal(today.program.isCalibration, false);
    assert.equal(today.mainBlock?.blockKey, "upper_a");
    assert.equal(today.weekSchedule.weekStart, "2026-11-29");

    const started = mutateBlock(today.mainBlock!.id, { action: "start" }, db);
    assert.equal(started.mainBlock?.id, "2026-11-30_upper_a");
    assert.equal(started.mainBlock?.status, "in_progress");

    const review = getWeeklyReport("2026-11-29", "2026-12-05", db);
    assert.equal(review.sessions.length, 7);
    assert.equal(review.program.weekNumber, 13);
  });

  test("Today stays read-only until the first explicit workout action", () => {
    const snapshot = () => db.$client.prepare(`
      select
        (select count(*) from days) as days,
        (select count(*) from blocks) as blocks,
        (select count(*) from week_adjustments) as weekAdjustments
    `).get();
    const before = snapshot();
    const today = getToday("2026-09-07", db);

    assert.deepEqual(snapshot(), before);
    assert.equal(today.mainBlock?.id, "2026-09-07_upper_a");

    mutateBlock(today.mainBlock!.id, { action: "start" }, db);
    assert.notDeepEqual(snapshot(), before);
    assert.equal(getToday("2026-09-07", db).mainBlock?.status, "in_progress");
  });

  test("delivers only evidence-backed first-workout baselines without recording actual sets", () => {
    const monday = getToday("2026-09-07", db);
    const activities = monday.mainBlock!.prescription.activities;
    const bench = activities.find((activity) => activity.key === "bench_press")!;
    assert.equal(bench.baseline?.basis, "plan_reference");
    assert.equal(bench.baseline?.suggested.loadMode, "external_weight");
    assert.equal(bench.baseline?.suggested.loadValue, 140);
    assert.equal(bench.baseline?.suggested.loadUnit, "lb");
    assert.equal(bench.baseline?.suggested.reps, null);
    assert.equal(bench.baseline?.suggested.rir, null);
    assert.equal(bench.baseline?.provenance?.sourceLine, 49);

    const highPull = activities.find((activity) => activity.key === "band_assisted_high_pull")!;
    assert.equal(highPull.baseline?.suggested.loadMode, "named_band_assistance");
    assert.equal(highPull.baseline?.suggested.bandLabel, "thick band");

    const weightedPullUp = activities.find((activity) => activity.key === "weighted_pull_up")!;
    assert.equal(weightedPullUp.baseline?.suggested.loadValue, null);
    assert.deepEqual(weightedPullUp.baseline?.suggested.loadValueRange, { min: 15, max: 20 });
    assert.equal(weightedPullUp.baseline?.suggested.loadUnit, "lb");

    const row = activities.find((activity) => activity.key === "chest_supported_or_cable_row")!;
    assert.equal(row.baseline?.status, "missing");
    assert.equal(row.baseline?.label, "No baseline yet");
    assert.equal(row.baseline?.suggested.loadValue, null);
    assert.equal(row.baseline?.provenance, null);

    const accessory = activities.find((activity) => activity.key === "accessory_slot")!;
    assert.equal(accessory.name, "Curls or rear delts — choose one");
    assert.deepEqual(accessory.sets, { min: 2, max: 2 });
    assert.deepEqual(accessory.reps, { min: 8, max: 15 });
    assert.equal(accessory.details?.variationRequired, true);
    assert.equal(monday.mainBlock!.actual.sets.length, 0);

    const sunday = getToday("2026-09-06", db);
    const squat = sunday.mainBlock!.prescription.activities.find((activity) => activity.key === "hack_squat")!;
    assert.equal(squat.name, "Hack squat");
    assert.equal(squat.baseline?.status, "missing");

    const thursday = getToday("2026-09-10", db);
    const incline = thursday.mainBlock!.prescription.activities.find((activity) => activity.key === "incline_dumbbell_press")!;
    assert.equal(incline.baseline?.status, "missing");
    assert.equal(incline.baseline?.label, "No baseline yet");
  });

  test("latest completed exact-exercise set overrides the static plan baseline", () => {
    const firstMonday = getToday("2026-09-07", db);
    const saved = writeSet({
      blockId: firstMonday.mainBlock!.id,
      exerciseKey: "bench_press",
      setNumber: 1,
      loadMode: "external_weight",
      loadValue: 62.5,
      loadUnit: "kg",
      reps: 6,
      rir: 1,
      completed: true,
    }, db);

    const nextMonday = getToday("2026-09-14", db);
    const bench = nextMonday.mainBlock!.prescription.activities.find((activity) => activity.key === "bench_press")!;
    assert.equal(bench.baseline?.basis, "logged_actual");
    assert.equal(bench.baseline?.suggested.loadValue, 62.5);
    assert.equal(bench.baseline?.suggested.loadUnit, "kg");
    assert.equal(bench.baseline?.suggested.reps, 6);
    assert.equal(bench.baseline?.suggested.rir, null);
    assert.equal(bench.baseline?.observed?.rir, 1);
    assert.equal(bench.baseline?.provenance?.sourceDate, "2026-09-07");
    assert.equal(bench.baseline?.provenance?.sourceSetId, saved.set.id);
    assert.equal(bench.baseline?.provenance?.evidenceKind, "logged_set");
  });

  test("promotes later required work and counts only complete or replaced work as completed", () => {
    const monday = getToday("2026-09-07", db);
    const afterUpper = mutateBlock(monday.mainBlock!.id, { action: "complete" }, db);
    assert.equal(afterUpper.mainBlock?.blockKey, "handstand_five");
    assert.equal(afterUpper.progress.requiredCompleted, 1);

    const afterSkip = mutateBlock(afterUpper.mainBlock!.id, { action: "skip" }, db);
    assert.equal(afterSkip.mainBlock?.blockKey, "flexibility");
    assert.equal(afterSkip.progress.requiredCompleted, 1);
    assert.ok(afterSkip.completedBlocks.some((block) => block.blockKey === "handstand_five" && block.status === "skipped"));

    const afterReplacement = mutateBlock(afterSkip.mainBlock!.id, {
      action: "replace",
      replacement: { activityType: "guided mobility" },
    }, db);
    assert.equal(afterReplacement.mainBlock, null);
    assert.equal(afterReplacement.progress.requiredCompleted, 2);

    const thursday = getToday("2026-09-10", db);
    const afterPartial = mutateBlock(thursday.mainBlock!.id, { action: "partial" }, db);
    assert.equal(afterPartial.mainBlock?.blockKey, "handstand_five");
    assert.equal(afterPartial.progress.requiredCompleted, 0);
  });

  test("does not repeat an active optional block in the optional list", () => {
    const friday = getToday("2026-09-11", db);
    const optional = friday.optionalBlocks.find((block) => block.blockKey === "optional_muscle_up")!;
    const started = mutateBlock(optional.id, { action: "start" }, db);
    assert.equal(started.mainBlock?.id, optional.id);
    assert.equal(started.optionalBlocks.some((block) => block.id === optional.id), false);
  });

  test("prescribes the approved complete flexibility routine on all seven days", () => {
    for (let offset = 0; offset < 7; offset += 1) {
      const date = new Date(Date.UTC(2026, 8, 6 + offset)).toISOString().slice(0, 10);
      const today = getToday(date, db);
      const flexibility = [today.mainBlock, ...today.laterBlocks, ...today.optionalBlocks].find((block) => block?.blockKey === "flexibility");
      assert.ok(flexibility, `${date} is missing flexibility`);
      assert.equal(flexibility.required, true);
      const activity = flexibility.prescription.activities[0];
      assert.equal(activity.durationSeconds, 705);
      assert.equal(activity.details?.rounds, 2);
      assert.equal(activity.details?.holdSeconds, 30);
      assert.equal(activity.details?.transitionSeconds, 15);
      assert.equal(activity.details?.autoStartNext, true);
      assert.equal((activity.details?.holds as unknown[]).length, 8);
      assert.equal(activity.details?.totalHolds, 16);
    }
  });

  test("alternates Lower A and B only after a completed lower session", () => {
    const first = getToday("2026-09-06", db);
    assert.equal(first.mainBlock?.blockKey, "lower_a");
    const viewedEarly = getToday("2026-09-13", db);
    assert.equal(viewedEarly.mainBlock?.blockKey, "lower_a");
    mutateBlock(first.mainBlock!.id, { action: "complete" }, db);

    const second = getToday("2026-09-13", db);
    assert.equal(second.mainBlock?.blockKey, "lower_b");
    mutateBlock(second.mainBlock!.id, { action: "skip", note: "Travel" }, db);

    const third = getToday("2026-09-20", db);
    assert.equal(third.mainBlock?.blockKey, "lower_b");
  });

  test("pins the first v7 test exposure to Lower B", () => {
    const today = getToday("2026-10-25", db);
    assert.equal(today.mainBlock?.blockKey, "lower_b");
    assert.equal(today.mainBlock?.name, "Lower B");
  });

  test("preserves Friday's run prescription when replaced by padel", () => {
    const friday = getToday("2026-09-11", db);
    assert.equal(friday.mainBlock?.blockKey, "easy_run");
    mutateBlock(friday.mainBlock!.id, {
      action: "replace",
      note: "Social match",
      replacement: { activityType: "padel", durationSeconds: 4_500, note: "Four sets" },
    }, db);

    const report = getWeeklyReport("2026-09-06", "2026-09-12", db);
    const run = report.sessions.find((session) => session.date === "2026-09-11")!.blocks.find((block) => block.blockKey === "easy_run")!;
    assert.equal(run.status, "replaced");
    assert.equal(run.replacement?.activityType, "padel");
    assert.equal(run.prescription.activities[0].type, "run");
    assert.deepEqual(run.prescription.activities[0].durationSeconds, { min: 2_100, max: 2_700 });
    assert.equal(report.requiredSummary.replaced, 1);
  });

  test("keeps original lb/kg values, named bands, unilateral results and nullable rest", () => {
    const monday = getToday("2026-09-07", db);
    const upper = monday.mainBlock!;
    const pull = writeSet({
      blockId: upper.id,
      exerciseKey: "weighted_pull_up",
      setNumber: 1,
      loadMode: "added_weight",
      loadValue: 20,
      loadUnit: "lb",
      reps: 5,
      rir: 1,
      completed: true,
    }, db);
    assert.equal(pull.set.loadValue, 20);
    assert.equal(pull.set.loadUnit, "lb");
    assert.equal(pull.set.restSeconds, null);

    const rested = writeSet({ id: pull.set.id, restSeconds: 137 }, db);
    assert.equal(rested.set.restSeconds, 137);
    assert.equal(rested.set.reps, 5);

    const bench = writeSet({
      blockId: upper.id,
      exerciseKey: "bench_press",
      setNumber: 1,
      loadMode: "external_weight",
      loadValue: 62.5,
      loadUnit: "kg",
      reps: 6,
      rir: 2,
      restSeconds: 120,
      completed: true,
    }, db);
    assert.equal(bench.set.loadValue, 62.5);
    assert.equal(bench.set.loadUnit, "kg");

    const band = writeSet({
      blockId: upper.id,
      exerciseKey: "band_assisted_high_pull",
      setNumber: 1,
      loadMode: "named_band_assistance",
      bandLabel: "thick green band",
      reps: 3,
      restSeconds: 90,
      details: { contactHeight: "lower chest" },
      completed: true,
    }, db);
    assert.equal(band.set.bandLabel, "thick green band");

    const sunday = getToday("2026-09-06", db);
    const unilateral = writeSet({
      blockId: sunday.mainBlock!.id,
      exerciseKey: "supported_single_leg_rdl",
      setNumber: 1,
      loadMode: "external_weight",
      loadValue: 24,
      loadUnit: "kg",
      leftReps: 8,
      rightReps: 7,
      rir: 2,
      restSeconds: 75,
      completed: true,
    }, db);
    assert.equal(unilateral.set.leftReps, 8);
    assert.equal(unilateral.set.rightReps, 7);
  });

  test("weekly report is evidence-only and includes symptom details and actuals", () => {
    const tuesday = getToday("2026-09-08", db);
    const knee = tuesday.laterBlocks.find((block) => block.blockKey === "knee_checkins")!;
    writeActivity({
      blockId: knee.id,
      activityKey: "knee_during",
      status: "complete",
      details: { timing: "during", severity: 3, note: "Mild ache after round four" },
      completed: true,
    }, db);

    const report = getWeeklyReport("2026-09-06", "2026-09-12", db);
    assert.equal("recommendations" in report, false);
    assert.equal(report.program.isCalibration, true);
    assert.deepEqual(report.symptomNotes[0], {
      date: "2026-09-08",
      timing: "during",
      severity: 3,
      note: "Mild ache after round four",
    });
    assert.equal(report.sessions.length, 7);

    const exported = getExport(db);
    assert.ok(exported.days.some((day) => day.date === "2026-09-08"));
  });

  test("Weekly Review materialization does not add untouched days to History", () => {
    const monday = getToday("2026-09-07", db);
    writeSet({
      blockId: monday.mainBlock!.id,
      exerciseKey: "bench_press",
      setNumber: 1,
      loadMode: "external_weight",
      loadValue: 140,
      loadUnit: "lb",
      reps: 6,
      rir: 1,
      completed: true,
    }, db);
    assert.deepEqual(getHistory({}, db).days.map((day) => day.date), ["2026-09-07"]);

    getWeeklyReport("2026-09-06", "2026-09-12", db);
    assert.deepEqual(getHistory({}, db).days.map((day) => day.date), ["2026-09-07"]);
  });

  test("puts Tuesday's next-morning knee observation on Wednesday Today", () => {
    const tuesday = getToday("2026-09-08", db);
    const tuesdayCheckins = tuesday.laterBlocks.find((block) => block.blockKey === "knee_checkins")!;
    assert.deepEqual(tuesdayCheckins.prescription.activities.map((activity) => activity.key), ["knee_during", "knee_evening"]);

    const wednesday = getToday("2026-09-09", db);
    const nextMorning = wednesday.laterBlocks.find((block) => block.blockKey === "knee_checkin_from_tuesday")!;
    assert.ok(nextMorning);
    assert.equal(nextMorning.required, true);
    assert.deepEqual(nextMorning.prescription.activities.map((activity) => activity.key), ["knee_next_morning"]);
    assert.equal(nextMorning.prescription.activities[0].details?.timing, "next_morning");

    writeActivity({
      blockId: nextMorning.id,
      activityKey: "knee_next_morning",
      status: "complete",
      details: { timing: "next_morning", severity: 1, note: "Settled overnight" },
      completed: true,
    }, db);
    const report = getWeeklyReport("2026-09-06", "2026-09-12", db);
    assert.ok(report.symptomNotes.some((note) => note.date === "2026-09-09" && note.timing === "next_morning" && note.severity === 1));
  });

  test("uses Sunday–Saturday boundaries and continues report sessions after the nominal program end", () => {
    const lastDay = getToday("2026-11-28", db);
    assert.equal(lastDay.dayName, "Saturday");
    assert.equal(lastDay.program.weekNumber, 12);
    const continued = getToday("2026-11-29", db);
    assert.equal(continued.dayName, "Sunday");
    assert.equal(continued.program.weekNumber, 13);

    const leading = getWeeklyReport("2026-09-05", "2026-09-11", db);
    assert.deepEqual(leading.range, { from: "2026-09-05", to: "2026-09-11" });
    assert.equal(leading.sessions[0].date, "2026-09-06");
    assert.equal(leading.sessions.length, 6);

    const trailing = getWeeklyReport("2026-11-22", "2026-11-29", db);
    assert.deepEqual(trailing.range, { from: "2026-11-22", to: "2026-11-29" });
    assert.equal(trailing.sessions.at(-1)?.date, "2026-11-29");
    assert.equal(trailing.sessions.length, 8);
  });
});
