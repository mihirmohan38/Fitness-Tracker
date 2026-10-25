import assert from "node:assert/strict";
import { test } from "node:test";

import { dayWorkoutMutationSchema, setWriteSchema } from "@/lib/server/validation";

const base = {
  blockId: "2026-09-07_upper_a",
  exerciseKey: "bench_press",
  setNumber: 1,
  completed: true,
};

test("numerical load modes require both the original value and unit", () => {
  for (const loadMode of ["external_weight", "added_weight", "machine_assistance"] as const) {
    assert.equal(setWriteSchema.safeParse({ ...base, loadMode }).success, false, loadMode);
    assert.equal(setWriteSchema.safeParse({ ...base, loadMode, loadValue: 20 }).success, false, `${loadMode} without unit`);
    assert.equal(setWriteSchema.safeParse({ ...base, loadMode, loadUnit: "lb" }).success, false, `${loadMode} without value`);
    assert.equal(setWriteSchema.safeParse({ ...base, loadMode, loadValue: 20, loadUnit: "lb" }).success, true, `${loadMode} with value and unit`);
  }
});

test("named bands require a nonblank label while unloaded modes do not", () => {
  assert.equal(setWriteSchema.safeParse({ ...base, loadMode: "named_band_assistance" }).success, false);
  assert.equal(setWriteSchema.safeParse({ ...base, loadMode: "named_band_assistance", bandLabel: "   " }).success, false);
  assert.equal(setWriteSchema.safeParse({ ...base, loadMode: "named_band_assistance", bandLabel: "thick green band" }).success, true);
  assert.equal(setWriteSchema.safeParse({ ...base, loadMode: "bodyweight" }).success, true);
  assert.equal(setWriteSchema.safeParse({ ...base, loadMode: "no_load" }).success, true);
});

test("rest-only updates by id remain valid", () => {
  assert.equal(setWriteSchema.safeParse({ id: 42, restSeconds: 126 }).success, true);
});

test("day workout mutations accept only revisioned discriminated operations", () => {
  assert.equal(dayWorkoutMutationSchema.safeParse({ expectedRevision: 0, operation: { type: "add", workoutKey: "upper_a" } }).success, true);
  assert.equal(dayWorkoutMutationSchema.safeParse({ expectedRevision: 1, operation: { type: "replace", slotId: "lower_a", workoutKey: "upper_b" } }).success, true);
  assert.equal(dayWorkoutMutationSchema.safeParse({ expectedRevision: -1, operation: { type: "add", workoutKey: "upper_a" } }).success, false);
  assert.equal(dayWorkoutMutationSchema.safeParse({ expectedRevision: 0, operation: { type: "add", workoutKey: "" } }).success, false);
  assert.equal(dayWorkoutMutationSchema.safeParse({ expectedRevision: 0, operation: { type: "restore", slotId: "lower_a", workoutKey: "upper_a" } }).success, false);
});
