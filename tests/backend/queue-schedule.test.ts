import assert from "node:assert/strict";
import test from "node:test";

import { validatePlan } from "@/lib/server/plan-validation";
import { nextQueueWorkout, queueBlocksForDate, queueWeekDay, resolvedBlocksForDate } from "@/lib/week-schedule";

import { customPlanInput } from "../fixtures/custom-plan";
import { queuePlanInput } from "../fixtures/queue-plan";

const plan = validatePlan(queuePlanInput);
const queue = plan.queue!;
const done = (date: string, blockKey: string) => ({ date, blockKey });
const next = (date: string, completions: Array<{ date: string; blockKey: string }>) => nextQueueWorkout(queue, date, completions)?.key;

test("workouts never done come first, in list order", () => {
  assert.equal(next("2026-12-14", []), "push");
  assert.equal(next("2026-12-15", [done("2026-12-14", "push")]), "pull");
  assert.equal(next("2026-12-16", [done("2026-12-14", "push"), done("2026-12-15", "pull")]), "legs");
  assert.equal(next("2026-12-16", [done("2026-12-14", "legs")]), "push", "an out-of-order completion leaves the others in list order");
});

test("once everything is done, the workout whose last completion is oldest is next", () => {
  const history = [done("2026-12-14", "push"), done("2026-12-15", "pull"), done("2026-12-16", "legs")];
  assert.equal(next("2026-12-17", history), "push");
  // Doing Push, Pull, then choosing Push again makes Legs next.
  assert.equal(next("2026-12-17", [done("2026-12-14", "push"), done("2026-12-15", "pull"), done("2026-12-16", "push")]), "legs");
  // Out-of-order completions: only each workout's most recent completion matters.
  assert.equal(next("2026-12-20", [...history, done("2026-12-17", "legs"), done("2026-12-18", "push"), done("2026-12-12", "pull")]), "pull");
});

test("ties are broken by list order", () => {
  assert.equal(next("2026-12-15", [done("2026-12-14", "push"), done("2026-12-14", "pull"), done("2026-12-14", "legs")]), "push");
  assert.equal(next("2026-12-16", [done("2026-12-14", "pull"), done("2026-12-14", "legs"), done("2026-12-15", "push")]), "pull");
});

test("completions on or after the date do not count for it", () => {
  assert.equal(next("2026-12-14", [done("2026-12-14", "push")]), "push", "a completion on the same date");
  assert.equal(next("2026-12-14", [done("2026-12-20", "push")]), "push", "a completion on a later date");
});

test("only the queue's own workouts count", () => {
  assert.equal(next("2026-12-15", [done("2026-12-14", "mobility"), done("2026-12-14", "pull_heavy")]), "push");
  assert.equal(nextQueueWorkout([], "2026-12-15", []), null);
});

test("a date shows its stored queue workout, nothing when past and untrained, or the next one", () => {
  const day = (storedKeys: string[], completions = [done("2026-12-14", "push")]) => ({ today: "2026-12-16", storedKeys, completions });
  assert.deepEqual(queueBlocksForDate(plan, "2026-12-14", day(["push", "mobility"])).map((block) => block.key), ["push"], "a stored workout keeps its identity");
  assert.deepEqual(queueBlocksForDate(plan, "2026-12-16", day(["legs", "pull"])).map((block) => block.key), ["pull", "legs"], "several stored ones are listed in queue order");
  assert.deepEqual(queueBlocksForDate(plan, "2026-12-15", day(["mobility"])), [], "an untrained past date is empty, not missed");
  assert.deepEqual(queueBlocksForDate(plan, "2026-12-16", day([])).map((block) => block.key), ["pull"], "today: the next workout");
  assert.deepEqual(queueBlocksForDate(plan, "2026-12-18", day([])).map((block) => block.key), ["pull"], "a future date: the next workout as things stand");
});

test("resolving a date puts the queue workout before the weekday's fixed workouts", () => {
  const resolved = resolvedBlocksForDate("2026-12-13", "2026-12-16", {}, null, plan, { today: "2026-12-16", storedKeys: [], completions: [] });
  assert.deepEqual(resolved.map((item) => [item.block.key, item.role, item.plannedDate]), [["push", "date_bound", "2026-12-16"], ["mobility", "date_bound", "2026-12-16"]]);
  assert.throws(() => resolvedBlocksForDate("2026-12-13", "2026-12-16", {}, null, plan), /queue plan needs/);
  // A weekly plan is unaffected and needs no queue context.
  const weekly = validatePlan(customPlanInput);
  assert.deepEqual(resolvedBlocksForDate("2026-12-13", "2026-12-14", {}, null, weekly).map((item) => item.block.key), ["push", "mobility"]);
});

test("a queue week shows stored and next workouts, leaves future days open, and swaps nothing", () => {
  const context = (storedKeys: string[]) => ({ today: "2026-12-15", storedKeys, completions: [done("2026-12-14", "push")] });
  const past = queueWeekDay(plan, "2026-12-14", context(["push"]));
  assert.deepEqual(past.queue, { status: "stored", blocks: [{ key: "push", name: "Push", required: true }] });
  assert.equal(past.focus, "Push");
  const untrained = queueWeekDay(plan, "2026-12-13", context([]));
  assert.deepEqual(untrained.queue, { status: "none", blocks: [] });
  assert.equal(untrained.focus, "Rest");
  const today = queueWeekDay(plan, "2026-12-15", context([]));
  assert.deepEqual(today.queue, { status: "next", blocks: [{ key: "pull", name: "Pull", required: true }] });
  assert.equal(today.focus, "Pull");
  const future = queueWeekDay(plan, "2026-12-17", context([]));
  assert.deepEqual(future.queue, { status: "open", blocks: [] });
  assert.equal(future.focus, "Open");
  for (const day of [past, untrained, today, future]) {
    assert.equal(day.canSwap, false);
    assert.equal(day.unavailableReason, "queue_plan");
    assert.equal(day.movableBundle, null);
    assert.deepEqual(day.anchoredBlocks.map((block) => block.key), ["mobility"]);
  }
});
