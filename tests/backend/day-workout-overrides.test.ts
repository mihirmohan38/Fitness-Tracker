import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";

import { blockOnePlan } from "@/data/block-1";
import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { StaleDayError } from "@/lib/server/api";
import { DayWorkoutValidationError, programWorkoutLibrary } from "@/lib/server/day-prescription";
import { getBlock, getExport, getHistory, getToday, mutateBlock, mutateDayWorkouts, writeSet } from "@/lib/server/training-data";

describe("day workout overrides", () => {
  let db: TrainingDatabase;
  const serverToday = "2026-09-06";

  beforeEach(() => {
    db = createDatabase(":memory:");
    migrate(db);
    seed(db);
  });

  afterEach(() => closeDatabase(db));

  test("workout library is unique, sorted, and limited to executable workout kinds", () => {
    const library = programWorkoutLibrary(blockOnePlan);
    assert.equal(new Set(library.map((item) => item.key)).size, library.length);
    assert.deepEqual([...new Set(library.map((item) => item.kind))], ["strength", "running", "skill"]);
    assert.ok(library.some((item) => item.key === "lower_a"));
    assert.ok(library.some((item) => item.key === "lower_b"));
    assert.equal(library.some((item) => item.key === "recovery"), false);
    assert.equal(library.some((item) => item.key === "flexibility"), false);

    const invalid = structuredClone(blockOnePlan);
    invalid.lowerVariants![0] = { ...invalid.lowerVariants![0], name: "Conflicting Lower A" };
    assert.throws(() => programWorkoutLibrary(invalid), DayWorkoutValidationError);
  });

  test("adds and removes optional work on a recovery day without changing required work", () => {
    const date = "2026-09-09";
    const before = getToday(date, db);
    const added = mutateDayWorkouts(date, { expectedRevision: 0, operation: { type: "add", workoutKey: "upper_a" } }, db, serverToday);
    const upper = added.optionalBlocks.find((block) => block.blockKey === "upper_a")!;
    assert.equal(added.mainBlock?.blockKey, "recovery");
    assert.equal(added.progress.requiredTotal, before.progress.requiredTotal);
    assert.equal(upper.required, false);
    assert.equal(upper.category, "optional");
    assert.equal(upper.dayProvenance.kind, "added");
    assert.match(upper.daySlotId, /^added:/);
    assert.equal(added.dayWorkoutRevision, 1);

    const removed = mutateDayWorkouts(date, { expectedRevision: 1, operation: { type: "remove_added", slotId: upper.daySlotId } }, db, serverToday);
    assert.equal(removed.optionalBlocks.some((block) => block.blockKey === "upper_a"), false);
    assert.equal(removed.dayWorkoutRevision, 2);
  });

  test("replaces and restores an untouched main workout while preserving date-bound work and required totals", () => {
    const date = "2026-09-07";
    const before = getToday(date, db);
    const replaced = mutateDayWorkouts(date, { expectedRevision: 0, operation: { type: "replace", slotId: "upper_a", workoutKey: "upper_b" } }, db, serverToday);
    assert.equal(replaced.mainBlock?.blockKey, "upper_b");
    assert.equal(replaced.mainBlock?.daySlotId, "upper_a");
    assert.deepEqual(replaced.mainBlock?.dayProvenance.kind === "replacement" && {
      key: replaced.mainBlock.dayProvenance.replacedBlockKey,
      name: replaced.mainBlock.dayProvenance.replacedBlockName,
    }, { key: "upper_a", name: "Upper A" });
    assert.equal(replaced.progress.requiredTotal, before.progress.requiredTotal);
    assert.deepEqual(replaced.laterBlocks.map((block) => block.blockKey), before.laterBlocks.map((block) => block.blockKey));

    const restored = mutateDayWorkouts(date, { expectedRevision: 1, operation: { type: "restore", slotId: "upper_a" } }, db, serverToday);
    assert.equal(restored.mainBlock?.blockKey, "upper_a");
    assert.equal(restored.mainBlock?.dayProvenance.kind, "prescribed");
    assert.equal(restored.dayWorkoutPrescription, null);
  });

  test("an added or replaced workout can start, freeze, and retain history/export provenance", () => {
    const addedDate = "2026-09-09";
    const added = mutateDayWorkouts(addedDate, { expectedRevision: 0, operation: { type: "add", workoutKey: "upper_a" } }, db, serverToday);
    const addedBlock = added.optionalBlocks.find((block) => block.blockKey === "upper_a")!;
    mutateBlock(addedBlock.id, { action: "start" }, db);
    assert.equal(getBlock(addedBlock.id, db).block.sessionPrescription?.block.key, "upper_a");
    assert.equal(getHistory({ date: addedDate }, db).days[0].blocks.find((block) => block.id === addedBlock.id)?.dayProvenance.kind, "added");

    const replacedDate = "2026-09-07";
    const replaced = mutateDayWorkouts(replacedDate, { expectedRevision: 0, operation: { type: "replace", slotId: "upper_a", workoutKey: "upper_b" } }, db, serverToday);
    mutateBlock(replaced.mainBlock!.id, { action: "start" }, db);
    assert.equal(getBlock(replaced.mainBlock!.id, db).block.sessionPrescription?.block.key, "upper_b");
    const exported = getExport(db);
    const day = exported.days.find((item) => item.date === replacedDate)!;
    assert.equal(day.workoutPrescription?.slots.find((slot) => slot.slotId === "upper_a")?.provenance.kind, "replacement");
  });

  test("rejects stale, duplicate, invalid, past, non-main, and evidenced mutations without partial writes", () => {
    const date = "2026-09-07";
    mutateDayWorkouts(date, { expectedRevision: 0, operation: { type: "add", workoutKey: "upper_b" } }, db, serverToday);
    const beforeStale = db.$client.serialize();
    assert.throws(() => mutateDayWorkouts(date, { expectedRevision: 0, operation: { type: "add", workoutKey: "lower_a" } }, db, serverToday), StaleDayError);
    assert.deepEqual(db.$client.serialize(), beforeStale);
    assert.throws(() => mutateDayWorkouts(date, { expectedRevision: 1, operation: { type: "add", workoutKey: "upper_a" } }, db, serverToday), /already active/);
    assert.throws(() => mutateDayWorkouts(date, { expectedRevision: 1, operation: { type: "add", workoutKey: "not_real" } }, db, serverToday), /from this program/);
    assert.throws(() => mutateDayWorkouts(date, { expectedRevision: 1, operation: { type: "replace", slotId: "handstand_five", workoutKey: "lower_a" } }, db, serverToday), /planned main/);
    assert.throws(() => mutateDayWorkouts("2026-09-06", { expectedRevision: 0, operation: { type: "add", workoutKey: "upper_a" } }, db, "2026-09-07"), /Past dates/);

    const evidencedDate = "2026-09-14";
    const main = getToday(evidencedDate, db).mainBlock!;
    writeSet({ blockId: main.id, exerciseKey: "bench_press", setNumber: 1, loadMode: "external_weight", loadValue: 100, loadUnit: "lb", reps: 5 }, db);
    const beforeEvidenceMutation = db.$client.serialize();
    assert.throws(() => mutateDayWorkouts(evidencedDate, { expectedRevision: 0, operation: { type: "replace", slotId: "upper_a", workoutKey: "upper_b" } }, db, serverToday), /started and can no longer/);
    assert.deepEqual(db.$client.serialize(), beforeEvidenceMutation);
  });
});
