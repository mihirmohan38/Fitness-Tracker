import assert from "node:assert/strict";
import test from "node:test";

import { blockOnePlan } from "@/data/block-1";
import { programWorkoutLibrary } from "@/lib/server/day-prescription";
import { PlanValidationError, unstartableWorkouts, validatePlan } from "@/lib/server/plan-validation";
import { movableDates, planRotations, releaseCutoff, resolvedBlocksForDate, rotationVariantBefore } from "@/lib/week-schedule";

import { customPlanInput } from "../fixtures/custom-plan";
import { queuePlanInput, sportExtra } from "../fixtures/queue-plan";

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

test("activities the workout screen would refuse are rejected at save time", () => {
  const exerciseOf = (plan: Record<string, any>) => plan.schedule.monday[0].activities[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
  rejects((plan) => { exerciseOf(plan).restSeconds = 1200; }, /schedule\.monday\.0\.activities\.0\.restSeconds/);
  rejects((plan) => { exerciseOf(plan).sets = { min: 3, max: 12 }; }, /schedule\.monday\.0\.activities\.0\.sets/);
  rejects((plan) => { exerciseOf(plan).reps = { min: 0, max: 0 }; }, /schedule\.monday\.0\.activities\.0\.reps/);
  rejects((plan) => { exerciseOf(plan).guidance = { cues: ["a", "b", "c", "d"] }; }, /guidance\.cues/);
  rejects((plan) => { exerciseOf(plan).guidance = { cues: ["a"], video: { title: "t", source: "s", url: "https://vimeo.com/123" } }; }, /guidance\.video\.url: Video must use an HTTPS YouTube URL\.$/);
  // A warm-up or run is checked by the same rules once the workout starts.
  rejects((plan) => { plan.schedule.saturday[0].activities[0].restSeconds = 1200; plan.schedule.monday[1].activities[0].restSeconds = 1200; }, /restSeconds/);
  const youtube = clone();
  youtube.schedule.monday[0].activities[0].guidance = { cues: ["Brace"], video: { title: "Bench", source: "Coach", url: "https://www.youtube.com/watch?v=abc" } };
  assert.equal(validatePlan(youtube).schedule.monday[0].activities[0].guidance?.cues[0], "Brace");
});

test("every workout of a valid plan can be started, and a failure names the workout", async () => {
  const { createSessionPrescription, parseSessionPrescription } = await import("@/lib/server/session-prescription");
  const plan = validatePlan(customPlanInput);
  for (const block of [...Object.values(plan.schedule).flat(), ...plan.rotations!.flatMap((rotation) => rotation.variants)]) {
    assert.ok(parseSessionPrescription(JSON.parse(JSON.stringify(createSessionPrescription(plan, block)))), block.key);
  }
  assert.deepEqual(unstartableWorkouts(plan), []);
  // The schema already refuses these values; the final check is a backstop for anything it misses.
  const broken = structuredClone(plan);
  broken.rotations![0].variants[2].activities[0].restSeconds = 1200;
  assert.deepEqual(unstartableWorkouts(broken), ['rotations.wednesday.pull_speed: workout "Pull (speed)" cannot be started: Stored session prescription targets are invalid.']);
});

test("a workout that moves on one day must move on every day it is scheduled", () => {
  rejects((plan) => { plan.schedule.friday.push(plan.schedule.monday[0]); }, /"push" moves in a week swap on monday but is fixed on friday/);
  rejects((plan) => { plan.movement.saturday = ["mobility"]; }, /"mobility" moves in a week swap on saturday but is fixed on monday/);
  // A fixed copy on a day that can never be swapped is fine: nothing can be moved onto that day.
  const fixedOnUnswappableDay = clone();
  fixedOnUnswappableDay.schedule.saturday = [fixedOnUnswappableDay.schedule.monday[0], ...fixedOnUnswappableDay.schedule.saturday];
  assert.ok(validatePlan(fixedOnUnswappableDay).schedule.saturday.some((workout) => workout.key === "push"));
  // Moving on both days is fine.
  const both = clone();
  both.schedule.friday.push(both.schedule.monday[0]);
  both.movement.friday = ["legs", "push"];
  assert.deepEqual(validatePlan(both).movement?.friday, ["legs", "push"]);
});

test("a stored plan with a workout movable on one day and fixed on another never shows it twice", () => {
  const plan = validatePlan(customPlanInput);
  // Bypasses the validator, as a plan stored before the rule existed would.
  plan.schedule.wednesday = [...plan.schedule.wednesday, plan.schedule.monday[0]];
  const swapped = { "2026-12-14": { originDate: "2026-12-16", lowerVariant: "pull_heavy" }, "2026-12-16": { originDate: "2026-12-14" } };
  const wednesday = resolvedBlocksForDate("2026-12-13", "2026-12-16", swapped, "pull_heavy", plan);
  assert.deepEqual(wednesday.map((item) => [item.block.key, item.role, item.plannedDate]), [["push", "movable_bundle", "2026-12-14"]]);
});

test("rotation variant keys are unique to one rotation", () => {
  rejects((plan) => {
    plan.schedule.friday = [plan.rotations[0].variants[0]];
    plan.movement.friday = ["pull_heavy"];
    plan.rotations.push({ day: "friday", variants: [plan.rotations[0].variants[0], plan.rotations[0].variants[1]] });
  }, /"pull_heavy" is a variant of more than one rotation/);
  rejects((plan) => { plan.schedule.monday.push(plan.rotations[0].variants[1]); }, /belongs to the wednesday rotation/);
  rejects((plan) => { plan.rotations[0].variants[1].kind = "running"; }, /rotations\.wednesday: every variant must have the same kind/);
});

test("a plan read back from the app can be saved again", () => {
  const once = validatePlan(customPlanInput);
  assert.deepEqual(validatePlan(once), once, "validatePlan is idempotent");
  const read = structuredClone(once) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  read.schedule.monday[0].activities[0].baseline = { status: "available", basis: "logged_actual", label: "Last logged" };
  read.schedule.saturday[0].activities[0].baseline = { status: "missing" };
  const resaved = validatePlan({ ...read, id: "ppl-copy" });
  assert.equal(resaved.schedule.monday[0].activities[0].baseline?.status, "missing", "a supplied baseline is discarded and regenerated");
  assert.equal(resaved.schedule.saturday[0].activities[0].baseline, undefined, "only exercises carry a baseline");
});

test("pinned variants cannot be dated before the plan starts", () => {
  rejects((plan) => { plan.pinnedVariants = { "2026-12-09": "pull_speed" }; }, /pinnedVariants\.2026-12-09: the date is before startsOn/);
  assert.equal(validatePlan({ ...clone(), pinnedVariants: { "2030-01-02": "pull_speed" } }).pinnedVariants?.["2030-01-02"], "pull_speed", "dates after totalWeeks are allowed");
});

test("details are limited to what the screens can show", () => {
  const flexibility = (holds: unknown) => ({
    key: "flexibility", name: "Flexibility", kind: "flexibility", category: "later", required: true, estimatedMinutes: 12, summary: "Holds",
    activities: [{ key: "flexibility_routine", name: "Flexibility routine", type: "flexibility", optional: false, details: { holds } }],
  });
  const hold = (index: number, side: unknown = null) => ({ key: `hold_${index}`, name: `Hold ${index}`, side });
  const eight = Array.from({ length: 8 }, (_, index) => hold(index));
  assert.equal(validatePlan({ ...clone(), schedule: { ...clone().schedule, sunday: [flexibility(eight)] } }).schedule.sunday[0].key, "flexibility");
  rejects((plan) => { plan.schedule.sunday = [flexibility(eight.slice(0, 4))]; }, /exactly 8 holds/);
  rejects((plan) => { plan.schedule.sunday = [flexibility([...eight.slice(0, 7), hold(7, "both")])]; }, /exactly 8 holds/);
  rejects((plan) => { plan.schedule.sunday = [flexibility([...eight.slice(0, 7), { name: "No key", side: null }])]; }, /exactly 8 holds/);

  rejects((plan) => { plan.schedule.monday[1].activities[0].details = { rounds: 0 }; }, /details\.rounds/);
  rejects((plan) => { plan.schedule.monday[1].activities[0].details = { rounds: 2.5 }; }, /details\.rounds/);
  rejects((plan) => { plan.schedule.monday[1].activities[0].details = { rounds: 31 }; }, /details\.rounds/);
  const rounds = clone();
  rounds.schedule.monday[1].activities[0].details = { rounds: 30 };
  rounds.schedule.saturday[0].activities[0].details = { rounds: 30 };
  assert.equal(validatePlan(rounds).schedule.monday[1].activities[0].details?.rounds, 30);

  // `details` itself is level 1; each object or array inside it adds a level.
  const nested = (depth: number): unknown => depth === 0 ? "leaf" : { next: nested(depth - 1) };
  const six = clone();
  six.schedule.monday[1].activities[0].details = nested(6) as Record<string, unknown>;
  six.schedule.saturday[0].activities[0].details = nested(6) as Record<string, unknown>;
  assert.ok(validatePlan(six), "details nested six levels deep are allowed");
  rejects((plan) => { plan.schedule.monday[1].activities[0].details = nested(7); }, /details: nested more than 6 levels/);
  let deep: unknown = "leaf";
  for (let level = 0; level < 100_000; level += 1) deep = [deep];
  assert.throws(() => validatePlan({ ...clone(), schedule: { monday: [{ ...clone().schedule.friday[0], activities: [{ ...clone().schedule.friday[0].activities[0], details: { deep } }] }] } }), (error) => error instanceof PlanValidationError && /nested too deeply/.test(error.issues.join(" ")));
});

test("a revision releases stored days from the later of its start and today in either plan's zone", () => {
  // 2026-12-14 02:00 in Singapore is still 2026-12-13 in Chicago.
  const instant = new Date("2026-12-13T18:00:00Z");
  const chicago = { startsOn: "2026-12-06", timezone: "America/Chicago" };
  const singapore = { startsOn: "2026-12-06", timezone: "Asia/Singapore" };
  assert.equal(releaseCutoff(chicago, singapore, instant), "2026-12-14", "moving from Singapore to Chicago");
  assert.equal(releaseCutoff(singapore, chicago, instant), "2026-12-14", "moving from Chicago to Singapore");
  assert.equal(releaseCutoff(chicago, null, instant), "2026-12-13", "no plan was active");
  assert.equal(releaseCutoff({ ...chicago, startsOn: "2026-12-20" }, singapore, instant), "2026-12-20", "a plan that starts later");
});

test("a plan without startsOn starts in the program week of the day it is saved", () => {
  const { startsOn: _queueStart, ...undatedQueue } = structuredClone(queuePlanInput); // eslint-disable-line @typescript-eslint/no-unused-vars
  assert.equal(validatePlan(undatedQueue, { today: "2026-12-12" }).startsOn, "2026-12-06", "a Saturday belongs to the week that began the Sunday before");
  assert.equal(validatePlan(undatedQueue, { today: "2026-12-13" }).startsOn, "2026-12-13", "on a Sunday the plan starts that day");
  // 18:00 UTC on Saturday 12 December is already Sunday 13 December in Singapore.
  const instant = new Date("2026-12-12T18:00:00Z");
  assert.equal(validatePlan(undatedQueue, { now: instant }).startsOn, "2026-12-13", "today is taken in the plan's zone");
  assert.equal(validatePlan({ ...undatedQueue, timezone: "America/Chicago" }, { now: instant }).startsOn, "2026-12-06");

  const { startsOn: _weeklyStart, ...undatedWeekly } = clone(); // eslint-disable-line @typescript-eslint/no-unused-vars
  assert.equal(validatePlan(undatedWeekly, { today: "2026-12-16" }).startsOn, "2026-12-13", "a weekly plan may leave it out too");
  assert.equal(validatePlan(queuePlanInput, { today: "2027-01-05" }).startsOn, "2026-12-13", "a given startsOn is kept");
});

test("extras are workouts with no day that can be added to any day", () => {
  const plan = validatePlan({ ...queuePlanInput, extras: [sportExtra] });
  assert.deepEqual(plan.extras?.map((block) => block.key), ["sport"]);
  assert.deepEqual(programWorkoutLibrary(plan).map((entry) => entry.key).sort(), ["legs", "pull", "push", "sport"], "an extra is in the library whatever its kind");
  assert.equal(validatePlan(queuePlanInput).extras, undefined, "a plan without extras is stored without the field");
  assert.ok(validatePlan({ ...clone(), extras: [sportExtra] }), "a weekly plan can have extras too");

  rejects((plan) => { plan.extras = []; }, /^extras/);
  rejects((plan) => { plan.extras = [sportExtra, sportExtra]; }, /extras: each workout must have a different key/);
  rejects((plan) => { plan.extras = [plan.schedule.monday[0]]; }, /extras: "push" is already planned/);
  rejects((plan) => { plan.extras = [{ ...sportExtra, activities: [] }]; }, /extras\.0\.activities/);
});

test("oversized and non-object input is rejected", () => {
  assert.throws(() => validatePlan(null), PlanValidationError);
  assert.throws(() => validatePlan("plan"), PlanValidationError);
  const huge = clone();
  huge.schedule.monday[0].setupNotes = "x".repeat(900);
  huge.schedule.tuesday = Array.from({ length: 12 }, (_, index) => ({ ...clone().schedule.friday[0], key: `filler_${index}`, activities: Array.from({ length: 40 }, (__, n) => ({ key: `e_${index}_${n}`, name: "x".repeat(110), type: "exercise", optional: false, sets: { min: 1, max: 1 }, details: { note: "y".repeat(1500) } })) }));
  assert.throws(() => validatePlan(huge), (error) => error instanceof PlanValidationError && /too large/.test(error.issues[0]));
});

const queueClone = () => structuredClone(queuePlanInput) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const queueRejects = (mutate: (plan: Record<string, any>) => void, pattern: RegExp) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  const plan = queueClone();
  mutate(plan);
  assert.throws(() => validatePlan(plan), (error) => error instanceof PlanValidationError && pattern.test(error.issues.join(" ")), String(pattern));
};

test("a queue plan is normalized: its queue keeps its order and no Block 1 default applies", () => {
  const plan = validatePlan(queuePlanInput);
  assert.deepEqual(plan.queue?.map((block) => block.key), ["push", "pull", "legs"]);
  assert.equal(plan.queue?.[0].activities[0].baseline?.status, "missing", "queue exercises get a baseline slot");
  assert.deepEqual(plan.movement, {});
  assert.deepEqual(plan.rotations, []);
  assert.deepEqual(movableDates("2026-12-13", plan), [], "no day of a queue plan can be swapped");
  assert.deepEqual(planRotations(plan), []);
  assert.deepEqual(unstartableWorkouts(plan), []);
  // A weekly plan gets no queue field, so plans saved before queues existed compare equal when saved again.
  assert.equal("queue" in validatePlan(customPlanInput), false);
});

test("queue rules are enforced with messages that say what to change", () => {
  queueRejects((plan) => { plan.queue = []; }, /queue: Too small/);
  queueRejects((plan) => { plan.queue = Array.from({ length: 13 }, (_, index) => ({ ...plan.queue[0], key: `w_${index}` })); }, /queue: Too big/);
  queueRejects((plan) => { plan.queue.push(plan.queue[0]); }, /queue: each workout must have a different key/);
  queueRejects((plan) => { plan.schedule.monday = [...plan.schedule.monday, plan.queue[1]]; }, /schedule\.monday: "pull" is in the queue and cannot also be fixed to monday/);
  queueRejects((plan) => { plan.movement = { monday: ["mobility"] }; }, /movement: a queue plan has no fixed training days to swap; remove movement/);
  queueRejects((plan) => { plan.rotations = [{ day: "monday", variants: [plan.queue[0], { ...plan.queue[1] }] }]; }, /rotations: a queue plan cannot have rotations; list every workout that takes turns in queue/);
  queueRejects((plan) => { plan.pinnedVariants = { "2026-12-14": "push" }; }, /pinnedVariants: a queue plan has no rotations to pin/);
  queueRejects((plan) => { plan.queue[1] = { ...plan.queue[1], key: "mobility" }; }, /defined differently|cannot also be fixed/);
  queueRejects((plan) => { delete plan.queue[2].activities[0].sets; }, /queue\.legs\.squat: an exercise needs a sets range/);
  // Empty movement, rotations and pins are what the app returns for a queue plan, so they are accepted.
  assert.ok(validatePlan({ ...queueClone(), movement: {}, rotations: [], pinnedVariants: {} }).queue);
  assert.ok(validatePlan({ ...queueClone(), schedule: {} }).queue, "a queue plan may fix nothing to a weekday");
});

test("a queue plan read back from the app can be saved again", () => {
  const once = validatePlan(queuePlanInput);
  assert.deepEqual(validatePlan(once), once, "validatePlan is idempotent for a queue plan");
  const resaved = validatePlan({ ...structuredClone(once), id: "ppl-queue-copy" });
  assert.deepEqual({ ...resaved, id: once.id }, once);
});
