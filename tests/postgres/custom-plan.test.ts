import assert from "node:assert/strict";
import test from "node:test";

import postgres, { type Sql } from "postgres";

import { publishProductionProgram } from "@/db/production-seed";
import { adjustWeek, getBlock, getExport, getHistory, getProgram, getToday, getWeekSchedule, getWeeklyReport, mutateBlock, mutateDayWorkouts, publishProgram } from "@/lib/server/production-data";

import { customPlanInput } from "../fixtures/custom-plan";
import {
  aCompletedQueueWorkoutEndsTheDayAndTheNextDayMovesOn,
  aDayOnAnotherPlanCannotBeSwappedOrUndone,
  aPastQueueDayKeepsItsWorkoutAfterLaterCompletions,
  aQueueShowsTheNextWorkoutTodayAndNothingOnUntrainedPastDays,
  choosingADifferentQueueWorkoutFollowsLongestSinceDone,
  switchingBetweenWeeklyAndQueuePlansKeepsRecordedDays,
  aPlanWithoutAStartDateStartsOnTheDayItIsSaved,
  anExtraIsAddedOnlyOnTheDaysItHappens,
  aFixedRotationDayShowsTheSameVariantInTheWeekAndToday,
  aPlanReadFromTheAppCanBeSavedAgain,
  aRevisionStartingLaterKeepsEarlierDaysOnTheOldPlan,
  customPlanRunsOnItsOwnDays,
  everyWorkoutOfAPlanCanBeStarted,
  revisedPlan,
  revisingAPlanKeepsRecordedDaysAndUpdatesUntouchedOnes,
  swapsFollowThePlansMovementRules,
  threeWayRotationAdvancesOnCompletion,
  type PlanRepository,
} from "../fixtures/custom-plan-scenarios";
import { OTHER_USER_ID, TEST_USER_ID, createProfile, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const repositoryFor = (sql: Sql, userId: string): PlanRepository => ({
  publish: (plan) => publishProgram(userId, plan, { sql }),
  today: (date) => getToday(userId, date, { sql }),
  mutate: (blockId, input) => mutateBlock(userId, blockId, input, { sql }),
  week: (weekStart) => getWeekSchedule(userId, weekStart, { sql }),
  adjust: (input) => adjustWeek(userId, input, { sql }),
  history: () => getHistory(userId, {}, { sql }),
  editDay: (date, input) => mutateDayWorkouts(userId, date, input, { sql }),
  block: (blockId) => getBlock(userId, blockId, { sql }),
  report: (from, to) => getWeeklyReport(userId, from, to, { sql }),
  exportDay: async (date) => {
    const day = (await getExport(userId, { sql })).days.find((item) => item.date === date);
    return day ? { blockKeys: day.blocks.map((block) => String((block as { block_key?: unknown }).block_key)).sort(), workoutPrescription: day.workoutPrescription } : null;
  },
});

/** A new profile with no plan, next to the owner who has Block 1. */
async function scenario(run: (repository: PlanRepository, sql: Sql, connectionString: string) => Promise<void>): Promise<void> {
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  try {
    await withIsolatedPostgres(async ({ sql, connectionString }) => {
      await publishProductionProgram(sql, TEST_USER_ID);
      await createProfile(sql, OTHER_USER_ID, "other@example.test");
      await run(repositoryFor(sql, OTHER_USER_ID), sql, connectionString);
    });
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
}

const options = { skip: !hasPostgresTestDatabase() };

test("a custom plan runs on its own days with its own workouts", options, () => scenario(customPlanRunsOnItsOwnDays));
test("a three-way rotation advances on completion and wraps", options, () => scenario(threeWayRotationAdvancesOnCompletion));
test("week swaps follow the plan's movement rules", options, () => scenario(swapsFollowThePlansMovementRules));
test("revising a plan keeps recorded days and updates untouched ones", options, () => scenario(revisingAPlanKeepsRecordedDaysAndUpdatesUntouchedOnes));
test("every workout of a plan can be started", options, () => scenario(everyWorkoutOfAPlanCanBeStarted));
test("a fixed rotation day shows the same variant in the week and on Today", options, () => scenario(aFixedRotationDayShowsTheSameVariantInTheWeekAndToday));
test("a revision starting later keeps earlier days on the old plan", options, () => scenario(aRevisionStartingLaterKeepsEarlierDaysOnTheOldPlan));
test("a day on another plan cannot be swapped or undone", options, () => scenario(aDayOnAnotherPlanCannotBeSwappedOrUndone));
test("a plan read from the app can be saved again", options, () => scenario(aPlanReadFromTheAppCanBeSavedAgain));
test("a queue shows the next workout today and nothing on untrained past days", options, () => scenario(aQueueShowsTheNextWorkoutTodayAndNothingOnUntrainedPastDays));
test("a completed queue workout ends the day and the next day moves on", options, () => scenario(aCompletedQueueWorkoutEndsTheDayAndTheNextDayMovesOn));
test("choosing a different queue workout follows longest since done", options, () => scenario(choosingADifferentQueueWorkoutFollowsLongestSinceDone));
test("a past queue day keeps its workout after later completions", options, () => scenario(aPastQueueDayKeepsItsWorkoutAfterLaterCompletions));
test("switching between weekly and queue plans keeps recorded days", options, () => scenario(switchingBetweenWeeklyAndQueuePlansKeepsRecordedDays));
test("a plan without a start date starts on the day it is saved", options, () => scenario(aPlanWithoutAStartDateStartsOnTheDayItIsSaved));
test("an extra is added only on the days it happens", options, () => scenario(anExtraIsAddedOnlyOnTheDaysItHappens));

/**
 * The test driver stores a text parameter cast to jsonb as a JSON string
 * scalar; the production driver stores an object. Rotation keys are read from
 * the plan in SQL, so the same behaviour is asserted for the object form.
 */
const storedAsObject = (repository: PlanRepository, sql: Sql): PlanRepository => ({
  ...repository,
  publish: async (plan) => {
    const result = await repository.publish(plan);
    await sql`update programs set plan_json = (plan_json #>> '{}')::jsonb where jsonb_typeof(plan_json) = 'string'`;
    assert.deepEqual((await sql`select distinct jsonb_typeof(plan_json) as kind from programs`).map((row) => row.kind), ["object"]);
    return result;
  },
});

test("rotations advance when the plan is stored as a JSON object", options, () => scenario((repository, sql) => threeWayRotationAdvancesOnCompletion(storedAsObject(repository, sql))));
test("swaps follow the plan when it is stored as a JSON object", options, () => scenario((repository, sql) => swapsFollowThePlansMovementRules(storedAsObject(repository, sql))));

test("a profile starts with no plan, and saving one never touches another profile", options, () => scenario(async (repository, sql) => {
  await assert.rejects(repository.today("2026-12-14"), (error) => (error as { code?: string }).code === "NO_PROGRAM");
  const ownerBefore = JSON.stringify(await sql`select id,active,plan_json from programs where user_id=${TEST_USER_ID}::uuid order by id`);

  await repository.publish(customPlanInput);
  assert.equal((await getProgram(OTHER_USER_ID, { sql })).program.id, customPlanInput.id);
  assert.equal(JSON.stringify(await sql`select id,active,plan_json from programs where user_id=${TEST_USER_ID}::uuid order by id`), ownerBefore);
  assert.equal((await getToday(TEST_USER_ID, "2026-12-14", { sql })).program.name, "Block 1");

  // The owner can save the very same plan id for themselves; ids are per profile.
  await publishProgram(TEST_USER_ID, customPlanInput, { sql });
  assert.equal((await getToday(TEST_USER_ID, "2026-12-14", { sql })).program.name, "Push Pull Legs");
  assert.deepEqual((await sql`select count(*)::int as n from programs where active`).map((row) => row.n), [2]);
}));

test("today follows the plan's time zone and is read without writing", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await publishProductionProgram(sql, TEST_USER_ID);
    await createProfile(sql, OTHER_USER_ID, "other@example.test");
    const { getPlanTimeZone, getTodayDate } = await import("@/lib/server/production-data");
    const { planToday } = await import("@/lib/week-schedule");
    // 2026-12-14 02:00 in Singapore is still 2026-12-13 in Chicago.
    const instant = new Date("2026-12-13T18:00:00Z");
    assert.equal(planToday({ timezone: "Asia/Singapore" }, instant), "2026-12-14");
    assert.equal(planToday({ timezone: "America/Chicago" }, instant), "2026-12-13");
    assert.equal(planToday(null, instant), "2026-12-13");
    assert.equal(planToday({ timezone: "Not/AZone" }, instant), "2026-12-13");

    const expected = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    assert.equal(await getTodayDate(OTHER_USER_ID, { sql }), expected("America/Chicago"), "no plan yet: default zone");
    await publishProgram(OTHER_USER_ID, customPlanInput, { sql });
    const labels: string[] = [];
    assert.equal(await getTodayDate(OTHER_USER_ID, { sql, onQuery: (label) => labels.push(label) }), expected("Asia/Singapore"));
    assert.deepEqual(labels, ["program"]);
    assert.equal(await getTodayDate(TEST_USER_ID, { sql }), expected("America/Chicago"), "Block 1 keeps Chicago");

    // Pages read only the zone; the browser takes today from its own clock in it.
    const programsNow = async () => JSON.stringify(await sql`select user_id,id,active,plan_json from programs order by user_id,id`);
    const before = await programsNow();
    assert.equal(await getPlanTimeZone("00000000-0000-4000-8000-0000000000ff", { sql }), "America/Chicago", "no plan: default zone");
    const zoneLabels: string[] = [];
    assert.equal(await getPlanTimeZone(OTHER_USER_ID, { sql, onQuery: (label) => zoneLabels.push(label) }), "Asia/Singapore");
    assert.deepEqual(zoneLabels, ["program"]);
    assert.equal(await getPlanTimeZone(TEST_USER_ID, { sql }), "America/Chicago", "Block 1 keeps Chicago; a profile never reads another's plan");
    assert.equal(await programsNow(), before, "reading the zone writes nothing");

    // An older row stored as a JSON string scalar reads the same.
    await sql`update programs set plan_json = to_jsonb(plan_json::text) where user_id=${OTHER_USER_ID}::uuid and active`;
    assert.deepEqual((await sql`select jsonb_typeof(plan_json) as kind from programs where user_id=${OTHER_USER_ID}::uuid and active`).map((row) => row.kind), ["string"]);
    assert.equal(await getPlanTimeZone(OTHER_USER_ID, { sql }), "Asia/Singapore");
    assert.equal(await getTodayDate(OTHER_USER_ID, { sql }), expected("Asia/Singapore"));
  });
});

const storedForm = async (sql: Sql) => (await sql`select jsonb_typeof(plan_json) as kind from programs where user_id=${OTHER_USER_ID}::uuid and id=${customPlanInput.id}`).map((row) => row.kind);

test("a plan is stored as an object, and re-saving it is not a conflict whichever form or key order it was stored in", options, () => scenario(async (repository, sql) => {
  await repository.publish(customPlanInput);
  assert.deepEqual(await storedForm(sql), ["object"], "the test driver stores the same form as the production driver");
  const saved = (await getProgram(OTHER_USER_ID, { sql })).program;

  // An older row written by postgres.js: a JSON string scalar, here with its keys in another order.
  const reordered = Object.fromEntries(Object.entries(saved).reverse());
  await sql`update programs set plan_json = to_jsonb(${JSON.stringify(reordered)}::text) where user_id=${OTHER_USER_ID}::uuid and id=${customPlanInput.id}`;
  assert.deepEqual(await storedForm(sql), ["string"]);
  assert.equal((await repository.publish(customPlanInput)).program.id, customPlanInput.id);

  await sql`update programs set plan_json = (plan_json #>> '{}')::jsonb where user_id=${OTHER_USER_ID}::uuid and id=${customPlanInput.id}`;
  assert.deepEqual(await storedForm(sql), ["object"]);
  assert.equal((await repository.publish(customPlanInput)).program.id, customPlanInput.id);

  await assert.rejects(repository.publish({ ...customPlanInput, name: "Renamed" }), (error) => (error as { code?: string }).code === "PLAN_CONFLICT");
}));

test("publishing keeps a future day whose workout was just started on the old plan", options, () => scenario(async (repository) => {
  await repository.publish(customPlanInput);
  const legs = (await repository.today("2026-12-18")).mainBlock!;
  await repository.mutate(legs.id, { action: "start" });
  await repository.publish(revisedPlan());
  const friday = await repository.today("2026-12-18");
  assert.equal(friday.program.version, "v1");
  assert.equal(friday.mainBlock?.blockKey, "legs");
  assert.equal(friday.mainBlock?.status, "in_progress");
  assert.equal((await repository.today("2026-12-25")).program.version, "v2", "an untouched day still follows the revision");
}));

/**
 * A start that commits while publishing is deciding what to release must be
 * seen. The other connection holds the block's row lock across the publish;
 * publishing locks candidate rows before it reads them, so it waits and then
 * keeps the day. Without that lock it would delete the started block.
 */
test("publishing waits for a concurrent start and keeps that day on the old plan", options, () => scenario(async (repository, sql, connectionString) => {
  await repository.publish(customPlanInput);
  // A week swap stores next Monday's blocks without recorded work.
  await repository.adjust({ action: "swap", weekStart: "2026-12-20", fromDate: "2026-12-21", toDate: "2026-12-23", expectedRevision: 0 });
  const blockId = "2026-12-21_pull_heavy";
  assert.equal((await sql`select status from blocks where user_id=${OTHER_USER_ID}::uuid and id=${blockId}`)[0]?.status, "not_started");

  const other = postgres(connectionString, { max: 1, prepare: false, onnotice: () => undefined });
  try {
    let publishing: Promise<unknown> | undefined;
    await other.begin(async (transaction) => {
      await transaction`update blocks set status='in_progress', started_at=now() where user_id=${OTHER_USER_ID}::uuid and id=${blockId}`;
      let settled = false;
      publishing = repository.publish(revisedPlan()).finally(() => { settled = true; });
      // Give the publish time to reach the locked row before the start commits.
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(settled, false, "publishing waits for the uncommitted start");
    });
    await publishing;
  } finally {
    await other.end({ timeout: 5 });
  }

  const monday = await repository.today("2026-12-21");
  assert.equal(monday.program.version, "v1");
  assert.equal(monday.mainBlock?.blockKey, "pull_heavy");
  assert.equal(monday.mainBlock?.status, "in_progress");
}));
