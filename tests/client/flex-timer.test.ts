import assert from "node:assert/strict";
import test from "node:test";
import { advanceTimer, newTimer, pauseTimer, restoreTimer, resumeTimer, snapshotTimer } from "../../src/lib/client/flex-timer";

test("a new timer starts, but a stale running hold restores from its durable snapshot paused", () => {
  const fresh = newTimer(1_000);
  assert.equal(fresh.running, true);
  const snapshot = snapshotTimer(fresh, 11_000);
  const restored = restoreTimer(snapshot, 911_000);
  assert.equal(restored.running, false);
  assert.equal(restored.phase, "hold");
  assert.equal(restored.index, 0);
  assert.equal(restored.remainingMs, 20_000);
  assert.equal(restored.elapsedMs, 10_000);
  assert.deepEqual(restored.completed, []);
  assert.deepEqual(advanceTimer(restored, 2_000_000), restored);
});

test("prep snapshots retain completed and skipped holds without counting time away", () => {
  const prep = advanceTimer(newTimer(0), 30_000);
  const snapshot = snapshotTimer({ ...prep, skipped: [4] }, 35_000);
  const restored = restoreTimer(snapshot, 935_000);
  assert.equal(restored.phase, "prep");
  assert.equal(restored.remainingMs, 10_000);
  assert.equal(restored.elapsedMs, 35_000);
  assert.deepEqual(restored.completed, [0]);
  assert.deepEqual(restored.skipped, [4]);
  const resumed = resumeTimer(restored, 1_000_000);
  assert.equal(advanceTimer(resumed, 1_009_999).index, 0);
  assert.equal(advanceTimer(resumed, 1_010_000).index, 1);
  assert.equal(advanceTimer(resumed, 1_010_000).elapsedMs, 45_000);
});

test("duplicate pause lifecycle signals are idempotent and preserve the first exit snapshot", () => {
  const paused = pauseTimer(newTimer(0), 12_000);
  assert.strictEqual(pauseTimer(paused, 912_000), paused);
  assert.strictEqual(snapshotTimer(paused, 912_000), paused);
  assert.equal(paused.remainingMs, 18_000);
  assert.equal(paused.elapsedMs, 12_000);
  const reopened = restoreTimer(paused, 1_000_000);
  assert.equal(reopened.remainingMs, 18_000);
  assert.equal(reopened.elapsedMs, 12_000);
});

test("explicit resume uses only remaining active time and normal final completion remains 705 seconds", () => {
  const paused = pauseTimer(newTimer(0), 10_000);
  const resumed = resumeTimer(restoreTimer(paused, 910_000), 1_000_000);
  assert.equal(advanceTimer(resumed, 1_019_999).phase, "hold");
  assert.equal(advanceTimer(resumed, 1_020_000).phase, "prep");
  const finished = advanceTimer(resumed, 1_695_000);
  assert.equal(finished.phase, "done");
  assert.equal(finished.elapsedMs, 705_000);
  assert.equal(finished.completed.length, 16);
  const reopened = restoreTimer(finished, 9_000_000);
  assert.equal(reopened.phase, "done");
  assert.equal(reopened.remainingMs, 0);
  assert.equal(reopened.elapsedMs, 705_000);
  assert.deepEqual(reopened.completed, finished.completed);
});
