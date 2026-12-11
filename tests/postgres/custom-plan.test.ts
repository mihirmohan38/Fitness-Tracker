import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { publishProductionProgram } from "@/db/production-seed";
import { adjustWeek, getHistory, getProgram, getToday, getWeekSchedule, mutateBlock, publishProgram } from "@/lib/server/production-data";

import { customPlanInput } from "../fixtures/custom-plan";
import {
  customPlanRunsOnItsOwnDays,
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
});

/** A new profile with no plan, next to the owner who has Block 1. */
async function scenario(run: (repository: PlanRepository, sql: Sql) => Promise<void>): Promise<void> {
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  try {
    await withIsolatedPostgres(async ({ sql }) => {
      await publishProductionProgram(sql, TEST_USER_ID);
      await createProfile(sql, OTHER_USER_ID, "other@example.test");
      await run(repositoryFor(sql, OTHER_USER_ID), sql);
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
    const { getTodayDate } = await import("@/lib/server/production-data");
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
  });
});
