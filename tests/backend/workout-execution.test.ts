import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { blockOnePlan } from "@/data/block-1";
import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import type { PrescriptionActivity, SetEntry } from "@/lib/contracts";
import { assembleExerciseMemory } from "@/lib/server/exercise-memory";
import { getBlock, getExport, getHistory, getProgram, getToday, getWeeklyReport, getWeekSchedule, modifyPrescription, mutateBlock, writeActivity, writeSet } from "@/lib/server/training-data";
import { exerciseGuidanceSchema, sessionPrescriptionSchema } from "@/lib/server/validation";

describe("workout execution data", () => {
  let db: TrainingDatabase;
  beforeEach(() => { db = createDatabase(":memory:"); migrate(db); seed(db); });
  afterEach(() => closeDatabase(db));
  const start = (date = "2026-09-14") => { const id = getToday(date, db).mainBlock!.id; mutateBlock(id, { action: "start" }, db); return id; };
  const bench = (blockId: string, setNumber: number, loadValue: number, loadUnit: "lb" | "kg" = "lb") => writeSet({ blockId, exerciseKey: "bench_press", setNumber, loadMode: "external_weight", loadValue, loadUnit, reps: 6, completed: true }, db);

  test("block detail is three pure reads at sparse and dense history cardinalities", () => {
    const older = start("2026-09-07");
    const current = start();
    const read = () => {
      const before = db.$client.serialize();
      const statements: string[] = [];
      const prepare = db.$client.prepare;
      db.$client.prepare = new Proxy(prepare, { apply(target, receiver, args) { statements.push(String(args[0])); return Reflect.apply(target, receiver, args); } });
      try { getBlock(current, db); } finally { db.$client.prepare = prepare; }
      assert.equal(statements.length, 3);
      assert.ok(statements.every((statement) => !/\b(insert|update|delete|merge|truncate)\b/i.test(statement)));
      assert.deepEqual(db.$client.serialize(), before);
    };
    read();
    for (let index = 1; index <= 30; index++) bench(older, index, 100 + index);
    read();
  });

  test("memory returns the entire latest exposure and an older unit-normalized record", () => {
    const older = start("2026-09-07"); bench(older, 1, 70, "kg");
    const prior = start("2026-09-14"); [100, 110, 105].forEach((load, index) => bench(prior, index + 1, load));
    writeSet({ blockId: prior, exerciseKey: "bench_press", setNumber: 4, loadMode: "external_weight", loadValue: 900, loadUnit: "lb", reps: 9, completed: false }, db);
    const current = start("2026-09-21"); bench(current, 1, 999);
    const memory = getBlock(current, db).block.exerciseMemory!.bench_press;
    assert.equal(memory.lastExposure!.date, "2026-09-14");
    assert.deepEqual(memory.lastExposure!.sets.map((set) => set.loadValue), [100, 110, 105]);
    assert.equal(memory.record!.date, "2026-09-07");
    assert.equal(memory.record!.set.loadValue, 70);
    assert.equal(memory.record!.set.loadUnit, "kg");
    assert.equal("details" in memory.lastExposure!.sets[0], false);
  });

  test("deltas and corrections preserve the committed timer and logical set identity", () => {
    const id = start();
    const timer = { startedAt: "2026-09-14T12:00:00.000Z", pausedMs: 0, targetSeconds: 180 };
    const input = { blockId: id, exerciseKey: "bench_press", setNumber: 1, loadMode: "external_weight" as const, loadValue: 100, loadUnit: "lb" as const, reps: 6, completed: true, details: { restTimer: timer } };
    const first = writeSet(input, db);
    const retry = writeSet(input, db);
    assert.equal(first.set.id, retry.set.id);
    assert.equal("block" in retry, false);
    const correction = writeSet({ id: first.set.id, loadValue: 105, details: { note: "Corrected" } }, db);
    assert.deepEqual(correction.set.details.restTimer, timer);
    assert.equal(getBlock(id, db).block.actual.sets.length, 1);
    assert.throws(() => writeSet({ id: first.set.id, exerciseKey: "weighted_pull_up" }, db), /identity/);
    const warmup = writeActivity({ blockId: id, activityKey: "warmup", status: "complete", durationSeconds: 60 }, db);
    assert.equal("block" in warmup, false);
    const edited = writeActivity({ id: warmup.activity.id, blockId: id, activityKey: "warmup", status: "partial" }, db);
    assert.equal(edited.activity.completedAt, warmup.activity.completedAt);
    assert.equal(edited.activity.durationSeconds, 60);
  });

  test("revisioned replacements preserve old actuals, reject stale writes, and export provenance", () => {
    const id = start();
    const original = bench(id, 1, 100);
    const result = modifyPrescription(id, { expectedRevision: 0, operation: { type: "replace", slotId: "bench_press", exerciseKey: "hack_squat", prescription: { sets: { min: 2, max: 2 } }, reason: "Equipment unavailable" } }, db);
    assert.equal(result.prescriptionRevision, 1);
    const slot = result.prescription.slots.find((item) => item.slotId === "bench_press")!;
    assert.equal(slot.original!.key, "bench_press");
    assert.equal(slot.effective.key, "hack_squat");
    assert.equal(slot.provenance.kind, "replacement");
    assert.equal(slot.provenance.kind === "replacement" && slot.provenance.replacedAfterCompletedSets, 1);
    const before = db.$client.serialize();
    assert.throws(() => modifyPrescription(id, { expectedRevision: 0, operation: { type: "skip", slotId: "bench_press" } }, db), /another tab/);
    assert.deepEqual(db.$client.serialize(), before);
    assert.throws(() => bench(id, 2, 100), /not prescribed/);
    assert.equal(writeSet({ id: original.set.id, loadValue: 102 }, db).set.exerciseKey, "bench_press");
    assert.equal(getHistory({ date: "2026-09-14" }, db).days[0].blocks[0].sessionPrescription!.changes.length, 1);
    assert.equal(getWeeklyReport("2026-09-14", "2026-09-14", db).sessions[0].blocks[0].sessionPrescription!.changes.length, 1);
    assert.equal(getExport(db).days[0].blocks[0].sessionPrescription!.changes.length, 1);
    assert.equal(mutateBlock(id, { action: "complete" }, db).completedBlocks.find((block) => block.id === id)!.status, "partial");
    for (const setNumber of [1, 2]) writeSet({ blockId: id, exerciseKey: "hack_squat", setNumber, loadMode: "external_weight", loadValue: 100, loadUnit: "lb", reps: 5, completed: true }, db);
    assert.equal(mutateBlock(id, { action: "complete" }, db).completedBlocks.find((block) => block.id === id)!.status, "complete");
  });

  test("add, extend, reorder, remove, and skip enforce evidence and warm-up invariants", () => {
    const id = start();
    let state = modifyPrescription(id, { expectedRevision: 0, operation: { type: "add", exerciseKey: "hack_squat", prescription: { sets: { min: 1, max: 1 } } } }, db);
    const added = state.prescription.slots.at(-1)!;
    assert.equal(added.countsTowardCompletion, false);
    state = modifyPrescription(id, { expectedRevision: 1, operation: { type: "update", slotId: added.slotId, prescription: { sets: { min: 2, max: 2 } } } }, db);
    const order = state.prescription.slots.map((slot) => slot.slotId);
    [order[order.length - 1], order[order.length - 2]] = [order[order.length - 2], order[order.length - 1]];
    state = modifyPrescription(id, { expectedRevision: 2, operation: { type: "reorder", orderedSlotIds: order } }, db);
    assert.throws(() => modifyPrescription(id, { expectedRevision: 3, operation: { type: "reorder", orderedSlotIds: [...order].reverse() } }, db), /Warm-up/);
    assert.throws(() => modifyPrescription(id, { expectedRevision: 3, operation: { type: "add", exerciseKey: "bench_press", prescription: {} } }, db), /already in/);
    state = modifyPrescription(id, { expectedRevision: 3, operation: { type: "remove_added", slotId: added.slotId } }, db);
    bench(id, 1, 100);
    assert.throws(() => modifyPrescription(id, { expectedRevision: 4, operation: { type: "update", slotId: "bench_press", prescription: { reps: { min: 1, max: 2 } } } }, db), /only add sets/);
    const currentSets = state.prescription.slots.find((slot) => slot.slotId === "bench_press")!.effective.sets!;
    state = modifyPrescription(id, { expectedRevision: 4, operation: { type: "update", slotId: "bench_press", prescription: { sets: { min: currentSets.min + 1, max: currentSets.max + 1 } } } }, db);
    state = modifyPrescription(id, { expectedRevision: 5, operation: { type: "skip", slotId: "weighted_pull_up" } }, db);
    const finish = mutateBlock(id, { action: "complete" }, db);
    assert.equal(finish.completedBlocks.find((block) => block.id === id)!.status, "partial");
    assert.equal(state.prescriptionRevision, 6);
  });

  test("historical reads and writes select the day's stored plan even without an active program", () => {
    const id = start();
    const priorName = getBlock(id, db).block.prescription.activities.find((activity) => activity.key === "bench_press")!.name;
    db.$client.prepare("update blocks set session_prescription_json=null where id=?").run(id);
    const future = structuredClone(blockOnePlan); future.id = "future-version"; future.version = "future";
    future.schedule.monday[0].activities.find((activity) => activity.key === "bench_press")!.name = "Future name";
    db.$client.prepare("update programs set active=0").run();
    db.$client.prepare("insert into programs (id,name,version,starts_on,plan_json,active) values (?,?,?,?,?,1)").run(future.id, future.name, future.version, future.startsOn, JSON.stringify(future));
    assert.equal(getBlock(id, db).block.prescription.activities.find((activity) => activity.key === "bench_press")!.name, priorName);
    assert.equal(getToday("2026-09-14", db).program.id, blockOnePlan.id);
    assert.equal(getToday("2026-09-21", db).program.id, future.id);
    bench(id, 1, 100);
    assert.equal(getBlock(id, db).block.sessionPrescription!.sourceProgram.id, blockOnePlan.id);
    db.$client.prepare("update programs set active=0").run();
    assert.equal(bench(id, 2, 105).set.loadValue, 105);
  });

  test("correcting an earlier lower completion never substitutes the later stored workout", () => {
    const earlier = start("2026-09-06");
    mutateBlock(earlier, { action: "complete" }, db);
    const later = start("2026-09-13");
    assert.ok(later.endsWith("lower_b"));
    mutateBlock(earlier, { action: "partial" }, db);
    assert.equal(getBlock(later, db).block.blockKey, "lower_b");
    assert.equal(getToday("2026-09-13", db).mainBlock!.blockKey, "lower_b");
    assert.equal(getToday("2026-09-13", db).weekSchedule.days[0].movableBundle!.mainBlockKey, "lower_b");
    assert.equal(getWeekSchedule("2026-09-13", db).days[0].focus, "Lower B");
    assert.equal(getWeekSchedule("2026-09-13", db, "2026-09-07").days[0].unavailableReason, "bundle_started");
    assert.equal(getHistory({ date: "2026-09-13" }, db).days[0].blocks[0].blockKey, "lower_b");
    assert.equal(getWeeklyReport("2026-09-13", "2026-09-13", db).sessions[0].blocks[0].blockKey, "lower_b");
    assert.ok(getExport(db).days[1].blocks.some((block) => block.blockKey === "lower_b"));
  });

  test("legacy program view and Review preserve stored prescriptions after later activation", () => {
    const legacy = structuredClone(blockOnePlan); delete legacy.lowerVariants;
    for (const block of Object.values(legacy.schedule).flat()) if (["lower_a", "lower_b"].includes(block.key)) block.activities = block.activities.filter((activity) => activity.key !== "warmup").map((activity) => { delete activity.guidance; return activity; });
    db.$client.prepare("update programs set plan_json=? where id=?").run(JSON.stringify(legacy), legacy.id);
    const program = getProgram(db);
    assert.ok(program.lowerVariants.every((block) => block.activities.every((activity) => activity.key !== "warmup" && !activity.guidance)));
    const id = start();
    const future = structuredClone(blockOnePlan); future.id = "block-next"; future.version = "next"; future.startsOn = "2027-01-03";
    db.$client.prepare("update programs set active=0").run();
    db.$client.prepare("insert into programs(id,name,version,starts_on,plan_json,active) values (?,?,?,?,?,1)").run(future.id, future.name, future.version, future.startsOn, JSON.stringify(future));
    const today = getToday("2026-09-14", db);
    assert.equal(today.program.id, legacy.id); assert.equal(today.weekSchedule.program.id, legacy.id);
    const review = getWeeklyReport("2026-09-14", "2026-09-14", db);
    assert.equal(review.sessions[0].blocks[0].id, id); assert.equal(review.program.id, legacy.id);
  });

  test("non-strength prescriptions reject modification without durable changes", () => {
    const id = "2026-09-14_flexibility";
    mutateBlock(id, { action: "start" }, db);
    const before = db.$client.serialize();
    assert.throws(() => modifyPrescription(id, { expectedRevision: 0, operation: { type: "update", slotId: "flexibility_routine", prescription: { sets: { min: 1, max: 1 } } } }, db), /only for strength/);
    assert.deepEqual(db.$client.serialize(), before);
  });

  test("recorded evidence stays attached after an added exercise is replaced again", () => {
    const id = start();
    const added = modifyPrescription(id, { expectedRevision: 0, operation: { type: "add", exerciseKey: "hack_squat", prescription: { sets: { min: 2, max: 2 } } } }, db).prescription.slots.at(-1)!;
    writeSet({ blockId: id, exerciseKey: "hack_squat", setNumber: 1, loadMode: "external_weight", loadValue: 100, loadUnit: "lb", reps: 5, completed: true }, db);
    const state = modifyPrescription(id, { expectedRevision: 1, operation: { type: "replace", slotId: added.slotId, exerciseKey: "seated_leg_curl", prescription: { sets: { min: 2, max: 2 } } } }, db);
    const before = db.$client.serialize();
    assert.throws(() => modifyPrescription(id, { expectedRevision: 2, operation: { type: "remove_added", slotId: added.slotId } }, db), /unstarted added/);
    const order = state.prescription.slots.map((slot) => slot.slotId);
    [order[order.length - 1], order[order.length - 2]] = [order[order.length - 2], order[order.length - 1]];
    assert.throws(() => modifyPrescription(id, { expectedRevision: 2, operation: { type: "reorder", orderedSlotIds: order } }, db), /recorded exercises/);
    assert.deepEqual(db.$client.serialize(), before);
    assert.equal(getBlock(id, db).block.actual.sets[0].exerciseKey, "hack_squat");
  });
});

test("memory ranking uses assistance minimum, unilateral weaker side and deterministic ties", () => {
  const base: SetEntry = { id: 1, blockId: "old", exerciseKey: "pull", setNumber: 1, loadMode: "machine_assistance", loadValue: 40, loadUnit: "lb", bandLabel: null, reps: 6, leftReps: null, rightReps: null, rir: null, restSeconds: null, details: {}, completedAt: "2026-09-01T12:00:00Z" };
  const activity: PrescriptionActivity = { key: "pull", name: "Pull", type: "exercise", optional: false, loadReference: { mode: "machine_assistance" } };
  const rows = [{ date: "2026-09-01", set: base }, { date: "2026-09-02", set: { ...base, id: 2, loadValue: 20, loadUnit: "kg" as const } }, { date: "2026-09-03", set: { ...base, id: 3, leftReps: 9, rightReps: 7 } }];
  assert.equal(assembleExerciseMemory("2026-09-14", [activity], rows).pull.record!.date, "2026-09-03");
  assert.equal(assembleExerciseMemory("2026-09-14", [{ ...activity, details: { variationRequired: true } }], rows).pull.record, null);
  assert.equal(assembleExerciseMemory("2026-09-14", [{ ...activity, loadReference: { mode: "named_band_assistance" } }], rows).pull.record, null);
});

test("guidance and prescription targets reject invalid publication and mutation inputs", () => {
  assert.equal(exerciseGuidanceSchema.safeParse({ cues: ["one", "two", "three", "four"] }).success, false);
  assert.equal(exerciseGuidanceSchema.safeParse({ cues: [], video: { title: "Demo", source: "Coach", url: "http://youtube.com/watch?v=x" } }).success, false);
  assert.equal(exerciseGuidanceSchema.safeParse({ cues: [], video: { title: "Demo", source: "Coach", url: "https://youtube.com.evil.test/watch?v=x" } }).success, false);
  assert.equal(sessionPrescriptionSchema.safeParse({ expectedRevision: 0, operation: { type: "update", slotId: "bench_press", prescription: { reps: { min: 9, max: 3 } } } }).success, false);
});
