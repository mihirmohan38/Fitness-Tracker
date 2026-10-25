import assert from "node:assert/strict";
import test from "node:test";
import type { ExerciseMemory, PrescriptionActivity, SessionActivitySlot, SetEntry, TrainingBlock } from "../../src/lib/contracts";
import { additionalSetTarget, carryDraft, draftFor, editDraft, initialDrafts, mergeSet, preloadDraft, restElapsed, slotHasEvidence } from "../../src/lib/client/workout-state";

const activity: PrescriptionActivity = { key: "bench", name: "Bench", type: "exercise", optional: false, sets: { min: 4, max: 4 }, reps: { min: 3, max: 5 }, loadReference: { mode: "external_weight", value: 90, unit: "lb" } };
const memory: ExerciseMemory = { lastExposure: { date: "2026-09-01", blockId: "old", sets: [100, 110, 105].map((loadValue, index) => ({ setNumber: index + 1, loadMode: "external_weight", loadValue, loadUnit: "lb", bandLabel: null, reps: 5 - index, leftReps: null, rightReps: null, rir: 2, variation: null })) }, record: null };
const actual: SetEntry = { id: 12, blockId: "today", exerciseKey: "bench", setNumber: 1, loadMode: "external_weight", loadValue: 115, loadUnit: "lb", bandLabel: null, reps: 4, leftReps: null, rightReps: null, rir: 1, restSeconds: null, details: { note: "do not copy", durationSeconds: 10 }, completedAt: "2026-09-08T12:00:00Z" };
const block = { prescription: { activities: [activity] }, actual: { sets: [], activities: [] }, exerciseMemory: { bench: memory } } as unknown as TrainingBlock;

test("adding a set extends both bounds of a ranged target", () => {
  assert.deepEqual(additionalSetTarget({ ...activity, sets: { min: 2, max: 3 } }), { min: 3, max: 4 });
});

test("replacement slots remain pinned when an earlier exercise identity has evidence", () => {
  const replacement = { ...activity, key: "incline_bench", name: "Incline bench" };
  const slot: SessionActivitySlot = { slotId: "bench", original: activity, effective: replacement, disposition: "active", countsTowardCompletion: true, provenance: { kind: "replacement", replacedActivityKey: activity.key, replacedActivityName: activity.name, replacedAfterCompletedSets: 1, reason: null, changedAt: "2026-09-08T12:01:00Z" } };
  const changed = { ...block, actual: { sets: [actual], activities: [] }, sessionPrescription: { schemaVersion: 1, sourceProgram: { id: "test", version: "1" }, block: { key: "upper", name: "Upper", kind: "strength", category: "main", required: true, estimatedMinutes: 60, summary: "" }, slots: [slot], changes: [{ type: "replace", slotId: slot.slotId, changedAt: "2026-09-08T12:01:00Z", reason: null, previousActivity: activity }] } } as TrainingBlock;
  assert.equal(slotHasEvidence(changed, slot), true);
});

test("preload preserves the same-number 100/110/105 pattern, with effort and notes blank", () => {
  const rows = initialDrafts(block).bench;
  assert.deepEqual(rows.map((row) => row.load), ["100", "110", "105", "90"]);
  assert.deepEqual(rows.slice(0, 3).map((row) => row.reps), ["5", "4", "3"]);
  for (const row of rows) { assert.equal(row.rir, ""); assert.equal(row.note, ""); assert.equal(row.touched, false); }
});
test("saved actuals and touched drafts beat carry-forward; a completed prior set beats historical memory", () => {
  const saved = draftFor(activity, actual);
  const touched = editDraft(draftFor(activity), { load: "117" });
  assert.equal(preloadDraft(activity, 2, memory, touched, saved), touched);
  assert.equal(preloadDraft(activity, 1, memory, saved), saved);
  const carried = preloadDraft(activity, 2, memory, undefined, saved);
  assert.equal(carried.load, "115"); assert.equal(carried.reps, "4");
  assert.equal(carried.source, "Carried from set 1");
  assert.equal(carried.note, ""); assert.equal(carried.rir, ""); assert.equal(carried.seconds, "");
});
test("carry-forward clears observations, identifiers, completion, and conversion state", () => {
  const previous = { ...draftFor(activity, actual), touched: true, variation: "tempo", leftSeconds: "12", rightSeconds: "13", quality: "high", contactHeight: "24", distance: "3", loadAnchor: { load: "100", unit: "lb" as const } };
  const carried = carryDraft(previous, 1);
  assert.deepEqual({ id: carried.id, rir: carried.rir, note: carried.note, variation: carried.variation, seconds: carried.seconds, leftSeconds: carried.leftSeconds, rightSeconds: carried.rightSeconds, quality: carried.quality, contactHeight: carried.contactHeight, distance: carried.distance, done: carried.done, touched: carried.touched, loadAnchor: carried.loadAnchor }, { id: undefined, rir: "", note: "", variation: "", seconds: "", leftSeconds: "", rightSeconds: "", quality: "", contactHeight: "", distance: "", done: false, touched: false, loadAnchor: undefined });
  assert.deepEqual({ loadMode: carried.loadMode, load: carried.load, unit: carried.unit, band: carried.band, reps: carried.reps, left: carried.left, right: carried.right }, { loadMode: previous.loadMode, load: previous.load, unit: previous.unit, band: previous.band, reps: previous.reps, left: previous.left, right: previous.right });
});
test("reload reconstruction carries a persisted current-session set into the next untouched draft", () => {
  const reloaded = initialDrafts({ ...block, actual: { sets: [actual], activities: [] } }).bench;
  assert.equal(reloaded[0].done, true);
  assert.equal(reloaded[1].load, "115");
  assert.equal(reloaded[1].reps, "4");
  assert.equal(reloaded[1].source, "Carried from set 1");
  assert.equal(reloaded[2].load, "105");
});
test("incompatible assistance cannot preload as external weight; named bands stay strings", () => {
  const incompatible = structuredClone(memory); incompatible.lastExposure!.sets[0].loadMode = "machine_assistance";
  assert.equal(preloadDraft(activity, 1, incompatible).load, "90");
  const bands = structuredClone(memory); Object.assign(bands.lastExposure!.sets[0], { loadMode: "named_band_assistance", loadValue: null, loadUnit: null, bandLabel: "Long red band" });
  const bandActivity = { ...activity, loadReference: { mode: "named_band_assistance" as const } };
  assert.equal(preloadDraft(bandActivity, 1, bands).band, "Long red band");
});
test("correction/retry merges one set and preserves the exact timestamp timer object", () => {
  const timer = { setId: 12, exerciseKey: "bench", setNumber: 1, startedAt: 1000, targetSeconds: 120, pausedAt: null, pausedMs: 0, endedAt: null };
  const saved = { ...actual, details: { restTimer: timer } };
  const updated = mergeSet(mergeSet(block, saved), { ...saved, loadValue: 120 });
  assert.equal(updated.actual.sets.length, 1); assert.equal(updated.actual.sets[0].loadValue, 120);
  assert.equal(updated.actual.sets[0].details.restTimer, timer);
  assert.equal(restElapsed(timer, 31_000), 30); assert.equal(restElapsed(timer, 61_000), 60);
  const carried = carryDraft(draftFor(activity, actual), 1); assert.equal(carried.seconds, "");
});
