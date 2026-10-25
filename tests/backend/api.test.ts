import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { NextRequest } from "next/server";

test("API reads Today, starts a block, saves a set, and records rest explicitly", async () => {
  const directory = mkdtempSync(join(tmpdir(), "training-log-api-"));
  process.env.TRAINING_LOG_DB_PATH = join(directory, "test.db");
  process.env.TRAINING_LOG_TEST_TODAY = "2026-09-07";
  const { initializeDatabase } = await import("@/db/init");
  initializeDatabase();
  const { GET: getToday } = await import("@/app/api/today/route");
  const response = await getToday(new NextRequest("http://localhost/api/today?date=2026-09-07"));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.date, "2026-09-07");
  assert.equal(body.program.weekNumber, 1);
  assert.equal(body.mainBlock.blockKey, "upper_a");
  const benchPrescription = body.mainBlock.prescription.activities.find((activity: { key: string }) => activity.key === "bench_press");
  assert.equal(benchPrescription.baseline.basis, "plan_reference");
  assert.equal(benchPrescription.baseline.suggested.loadValue, 140);
  assert.equal(body.mainBlock.actual.sets.length, 0);
  assert.equal(body.weekSchedule.weekStart, "2026-09-06");
  assert.equal(body.weekSchedule.weekEnd, "2026-09-12");
  assert.equal(body.weekSchedule.program.id, body.program.id);
  assert.equal(body.weekSchedule.program.version, body.program.version);
  assert.equal(body.weekSchedule.revision, 0);
  assert.equal(body.weekSchedule.days.length, 7);
  assert.ok(Array.isArray(body.laterBlocks));
  assert.ok(Array.isArray(body.optionalBlocks));
  assert.ok(Array.isArray(body.completedBlocks));

  const { PATCH: patchDayWorkouts } = await import("@/app/api/days/[date]/workouts/route");
  const addResponse = await patchDayWorkouts(
    new NextRequest("http://localhost/api/days/2026-09-07/workouts", {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 0, operation: { type: "add", workoutKey: "lower_b" } }),
      headers: { "Content-Type": "application/json" },
    }),
    { params: Promise.resolve({ date: "2026-09-07" }) },
  );
  assert.equal(addResponse.status, 200);
  const dayChanged = await addResponse.json();
  assert.equal(dayChanged.dayWorkoutRevision, 1);
  assert.equal(dayChanged.optionalBlocks.some((block: { blockKey: string }) => block.blockKey === "lower_b"), true);

  const staleDayResponse = await patchDayWorkouts(
    new NextRequest("http://localhost/api/days/2026-09-07/workouts", {
      method: "PATCH",
      body: JSON.stringify({ expectedRevision: 0, operation: { type: "add", workoutKey: "upper_b" } }),
      headers: { "Content-Type": "application/json" },
    }),
    { params: Promise.resolve({ date: "2026-09-07" }) },
  );
  assert.equal(staleDayResponse.status, 409);
  assert.equal((await staleDayResponse.json()).error.code, "STALE_DAY");

  const { POST: postBlock } = await import("@/app/api/blocks/[id]/route");
  const startedResponse = await postBlock(
    new NextRequest(`http://localhost/api/blocks/${body.mainBlock.id}`, {
      method: "POST",
      body: JSON.stringify({ action: "start" }),
      headers: { "Content-Type": "application/json" },
    }),
    { params: Promise.resolve({ id: body.mainBlock.id }) },
  );
  assert.equal(startedResponse.status, 200);
  const started = await startedResponse.json();
  assert.equal(started.mainBlock.status, "in_progress");

  const { POST: postSet } = await import("@/app/api/sets/route");
  const setResponse = await postSet(new NextRequest("http://localhost/api/sets", {
    method: "POST",
    body: JSON.stringify({
      blockId: body.mainBlock.id,
      exerciseKey: "bench_press",
      setNumber: 1,
      loadMode: "external_weight",
      loadValue: 140,
      loadUnit: "lb",
      reps: 6,
      rir: 1,
      completed: true,
    }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(setResponse.status, 200);
  const saved = await setResponse.json();
  assert.equal(saved.set.restSeconds, null);

  const restResponse = await postSet(new NextRequest("http://localhost/api/sets", {
    method: "POST",
    body: JSON.stringify({ id: saved.set.id, restSeconds: 126 }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(restResponse.status, 200);
  const rested = await restResponse.json();
  assert.equal(rested.set.restSeconds, 126);
  assert.equal(rested.set.loadUnit, "lb");

  const invalidLoad = await postSet(new NextRequest("http://localhost/api/sets", {
    method: "POST",
    body: JSON.stringify({ blockId: body.mainBlock.id, exerciseKey: "bench_press", setNumber: 2, loadMode: "external_weight", reps: 5, completed: true }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(invalidLoad.status, 400);

  const invalidBand = await postSet(new NextRequest("http://localhost/api/sets", {
    method: "POST",
    body: JSON.stringify({ blockId: body.mainBlock.id, exerciseKey: "band_assisted_high_pull", setNumber: 1, loadMode: "named_band_assistance", bandLabel: "   ", reps: 3, completed: true }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(invalidBand.status, 400);

  const bodyweight = await postSet(new NextRequest("http://localhost/api/sets", {
    method: "POST",
    body: JSON.stringify({ blockId: body.mainBlock.id, exerciseKey: "bench_press", setNumber: 2, loadMode: "bodyweight", reps: 5, completed: true }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(bodyweight.status, 200);

  const { GET: getWeek, POST: postWeek } = await import("@/app/api/week-adjustments/route");
  const weekResponse = await getWeek(new NextRequest("http://localhost/api/week-adjustments?weekStart=2026-09-06"));
  assert.equal(weekResponse.status, 200);
  const week = await weekResponse.json();
  assert.equal(week.today, "2026-09-07");
  assert.equal(week.revision, 0);

  const swapResponse = await postWeek(new NextRequest("http://localhost/api/week-adjustments", {
    method: "POST",
    body: JSON.stringify({ action: "swap", weekStart: "2026-09-06", fromDate: "2026-09-09", toDate: "2026-09-10", expectedRevision: 0 }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(swapResponse.status, 200);
  const swap = await swapResponse.json();
  assert.equal(swap.schedule.revision, 1);

  const staleResponse = await postWeek(new NextRequest("http://localhost/api/week-adjustments", {
    method: "POST",
    body: JSON.stringify({ action: "swap", weekStart: "2026-09-06", fromDate: "2026-09-09", toDate: "2026-09-11", expectedRevision: 0 }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(staleResponse.status, 409);
  assert.equal((await staleResponse.json()).error.code, "STALE_WEEK");
});
