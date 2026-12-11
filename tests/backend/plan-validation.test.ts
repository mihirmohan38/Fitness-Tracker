import assert from "node:assert/strict";
import test from "node:test";

import { blockOnePlan } from "@/data/block-1";
import { PlanValidationError, validatePlan } from "@/lib/server/plan-validation";
import { movableDates, planRotations, rotationVariantBefore } from "@/lib/week-schedule";

import { customPlanInput } from "../fixtures/custom-plan";

const clone = () => structuredClone(customPlanInput) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const rejects = (mutate: (plan: Record<string, any>) => void, pattern: RegExp) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const plan = clone();
  mutate(plan);
  assert.throws(() => validatePlan(plan), (error) => error instanceof PlanValidationError && pattern.test(error.issues.join(" ")), String(pattern));
};

test("a valid custom plan is normalized so no Block 1 default applies to it", () => {
  const plan = validatePlan(customPlanInput);
  assert.deepEqual(Object.keys(plan.schedule), ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]);
  assert.deepEqual(plan.schedule.sunday, []);
  assert.deepEqual(plan.movement, { monday: ["push"], wednesday: ["pull_heavy"], friday: ["legs"] });
  assert.deepEqual(planRotations(plan).map((rotation) => [rotation.day, rotation.keys]), [["wednesday", ["pull_heavy", "pull_volume", "pull_speed"]]]);
  assert.deepEqual(movableDates("2026-12-13", plan), ["2026-12-14", "2026-12-16", "2026-12-18"]);
  assert.equal(plan.schedule.monday[0].activities[0].baseline?.status, "missing", "exercises get a baseline slot");
  assert.equal(plan.schedule.saturday[0].activities[0].baseline, undefined);

  const empty = validatePlan({ ...clone(), movement: undefined, rotations: undefined, schedule: { monday: [clone().schedule.monday[0]] } });
  assert.deepEqual(empty.movement, {});
  assert.deepEqual(empty.rotations, []);
  assert.deepEqual(movableDates("2026-12-13", empty), [], "a plan that declares no movement has no swappable days");
});

test("a rotation advances one variant per completed workout of that rotation and wraps", () => {
  const plan = validatePlan(customPlanInput);
  const done = (date: string, blockKey: string) => ({ date, blockKey });
  assert.equal(rotationVariantBefore(plan, "2026-12-16", []), "pull_heavy");
  assert.equal(rotationVariantBefore(plan, "2026-12-23", [done("2026-12-16", "pull_heavy")]), "pull_volume");
  assert.equal(rotationVariantBefore(plan, "2026-12-30", [done("2026-12-16", "pull_heavy"), done("2026-12-23", "pull_volume")]), "pull_speed");
  assert.equal(rotationVariantBefore(plan, "2027-01-06", [done("2026-12-16", "pull_heavy"), done("2026-12-23", "pull_volume"), done("2026-12-30", "pull_speed")]), "pull_heavy");
  assert.equal(rotationVariantBefore(plan, "2026-12-23", [done("2026-12-14", "push"), done("2026-12-23", "pull_heavy")]), "pull_heavy", "other workouts and same-day completions do not advance it");
  assert.equal(rotationVariantBefore(plan, "2026-12-14", [done("2026-12-16", "pull_heavy")]), null, "a weekday without a rotation has no variant");
});

test("Block 1 keeps its built-in rules", () => {
  assert.deepEqual(planRotations(blockOnePlan).map((rotation) => [rotation.day, rotation.keys]), [["sunday", ["lower_a", "lower_b"]]]);
  assert.deepEqual(movableDates("2026-09-06", blockOnePlan), ["2026-09-06", "2026-09-07", "2026-09-09", "2026-09-10", "2026-09-11"]);
});

test("structural problems are rejected with a message that names the place", () => {
  rejects((plan) => { plan.startsOn = "2026-12-14"; }, /startsOn must be a Sunday/);
  rejects((plan) => { plan.startsOn = "2026-02-30"; }, /startsOn/);
  rejects((plan) => { plan.id = "Has Spaces"; }, /^id:/);
  rejects((plan) => { plan.extra = true; }, /extra|Unrecognized/i);
  rejects((plan) => { plan.schedule.funday = []; }, /schedule/);
  rejects((plan) => { plan.schedule.monday[0].key = "Push-1"; }, /schedule\.monday\.0\.key/);
  rejects((plan) => { plan.schedule.monday.push(plan.schedule.monday[0]); }, /appears twice/);
  rejects((plan) => { plan.schedule.friday[0].activities.push(plan.schedule.friday[0].activities[0]); }, /activity keys must be unique/);
  rejects((plan) => { delete plan.schedule.friday[0].activities[0].sets; }, /needs a sets range/);
  rejects((plan) => { plan.schedule.saturday[0] = { ...plan.schedule.saturday[0], summary: "Different" }; }, /defined differently/);
  rejects((plan) => { plan.timezone = "Mars/Olympus"; }, /not a known time zone/);
  rejects((plan) => { plan.calibrationWeeks = [9]; }, /beyond totalWeeks/);
  rejects((plan) => { plan.schedule.monday[0].activities[0].guidance = { cues: ["x"], video: { title: "t", source: "s", url: "javascript:alert(1)" } }; }, /url/);
});

test("movement, rotation and pin rules are enforced", () => {
  rejects((plan) => { plan.movement.monday = ["legs"]; }, /movement\.monday: "legs" is not scheduled/);
  rejects((plan) => { plan.movement.wednesday = []; plan.movement.friday = ["legs"]; plan.schedule.wednesday.push(plan.schedule.saturday[0]); plan.movement.wednesday = ["mobility"]; }, /a rotation on a swappable day must move with it/);
  rejects((plan) => { plan.schedule.wednesday = [plan.rotations[0].variants[1]]; }, /list the rotation's first variant/);
  rejects((plan) => { plan.schedule.friday.push(plan.rotations[0].variants[2]); }, /belongs to the wednesday rotation/);
  rejects((plan) => { plan.rotations.push(structuredClone(plan.rotations[0])); }, /more than one rotation/);
  rejects((plan) => { plan.rotations[0].variants[1].key = "pull_heavy"; }, /variants must have different keys|defined differently/);
  rejects((plan) => { plan.rotations[0].variants = [plan.rotations[0].variants[0]]; }, /rotations/);
  rejects((plan) => { plan.pinnedVariants = { "2026-12-16": "legs" }; }, /not a variant of a wednesday rotation/);
  rejects((plan) => { plan.pinnedVariants = { "2026-12-17": "pull_speed" }; }, /not a variant of a thursday rotation/);
  assert.equal(validatePlan({ ...clone(), pinnedVariants: { "2026-12-16": "pull_speed" } }).pinnedVariants?.["2026-12-16"], "pull_speed");
});

test("oversized and non-object input is rejected", () => {
  assert.throws(() => validatePlan(null), PlanValidationError);
  assert.throws(() => validatePlan("plan"), PlanValidationError);
  const huge = clone();
  huge.schedule.monday[0].setupNotes = "x".repeat(900);
  huge.schedule.tuesday = Array.from({ length: 12 }, (_, index) => ({ ...clone().schedule.friday[0], key: `filler_${index}`, activities: Array.from({ length: 40 }, (__, n) => ({ key: `e_${index}_${n}`, name: "x".repeat(110), type: "exercise", optional: false, sets: { min: 1, max: 1 }, details: { note: "y".repeat(1500) } })) }));
  assert.throws(() => validatePlan(huge), (error) => error instanceof PlanValidationError && /too large/.test(error.issues[0]));
});
