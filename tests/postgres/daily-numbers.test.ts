import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import * as hosted from "@/lib/server/daily-numbers/postgres";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import { addCalendarDays } from "@/lib/week-schedule";

import {
  anIngestTokenResolvesToItsProfileUntilReplaced,
  correctingAnEntryChangesTheTotals,
  DAILY_TODAY,
  datesWithNothingRecordedAreReturnedAsGaps,
  foodEntriesAreValidated,
  nutritionTotalsAreTheSumOfTheDaysEntries,
  stepsForADayAreReplacedNotAdded,
  targetsArePartiallyUpdatedAndCanBeCleared,
  writesOutsideTheDateWindowAreRefused,
  type DailyNumbersRepository,
} from "../fixtures/daily-numbers-scenarios";
import { OTHER_USER_ID, TEST_USER_ID, createProfile, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const options = { skip: !hasPostgresTestDatabase() };

function repositoryFor(sql: Sql, userId: string): DailyNumbersRepository {
  const repo = { sql };
  return {
    profileId: userId,
    getDailyNumbers: (range) => hosted.getDailyNumbers(userId, range, repo),
    getFoodEntries: (date) => hosted.getFoodEntries(userId, date, repo),
    setTargets: (input) => hosted.setTargets(userId, input, repo),
    setSteps: (input) => hosted.setSteps(userId, input, repo),
    addFoodEntry: (input) => hosted.addFoodEntry(userId, input, repo),
    updateFoodEntry: (id, input) => hosted.updateFoodEntry(userId, id, input, repo),
    deleteFoodEntry: (id) => hosted.deleteFoodEntry(userId, id, repo),
    createIngestToken: () => hosted.createIngestToken(userId, repo),
    resolveIngestToken: (token) => hosted.resolveIngestToken(token, repo),
    ingestTokenLastUsed: async () => {
      const [row] = await sql<Array<{ last_used_at: Date | null }>>`select last_used_at from ingest_tokens where user_id=${userId}::uuid`;
      return row?.last_used_at ? new Date(row.last_used_at).toISOString() : null;
    },
    storedTokenHashes: async () => (await sql<Array<{ token_hash: string }>>`select token_hash from ingest_tokens where user_id=${userId}::uuid`).map((row) => row.token_hash),
  };
}

/** Two profiles; the scenario runs as the second, next to the first-owner profile. */
async function scenario(run: (repository: DailyNumbersRepository, sql: Sql) => Promise<void>): Promise<void> {
  process.env.TRAINING_LOG_TEST_TODAY = DAILY_TODAY;
  try {
    await withIsolatedPostgres(async ({ sql }) => {
      await createProfile(sql, OTHER_USER_ID, "other@example.test");
      await run(repositoryFor(sql, OTHER_USER_ID), sql);
    });
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
}

test("daily numbers: nutrition totals are the sum of the day's entries", options, () => scenario(nutritionTotalsAreTheSumOfTheDaysEntries));
test("daily numbers: correcting or deleting an entry changes the totals", options, () => scenario(correctingAnEntryChangesTheTotals));
test("daily numbers: steps for a day are replaced, not added", options, () => scenario(stepsForADayAreReplacedNotAdded));
test("daily numbers: targets are partially updated and can be cleared", options, () => scenario(targetsArePartiallyUpdatedAndCanBeCleared));
test("daily numbers: dates with nothing recorded are returned as gaps", options, () => scenario(datesWithNothingRecordedAreReturnedAsGaps));
test("daily numbers: writes outside the date window are refused", options, () => scenario(writesOutsideTheDateWindowAreRefused));
test("daily numbers: food entries are validated", options, () => scenario(foodEntriesAreValidated));
test("daily numbers: an ingest token resolves to its profile until replaced", options, () => scenario(anIngestTokenResolvesToItsProfileUntilReplaced));

test("daily numbers: two profiles never see or change each other's rows", options, () => scenario(async (other, sql) => {
  const owner = repositoryFor(sql, TEST_USER_ID);
  await owner.setTargets({ steps: 10_000, calories: 2200 });
  await owner.setSteps({ date: DAILY_TODAY, steps: 8000, source: "manual" });
  const ownersMeal = await owner.addFoodEntry({ date: DAILY_TODAY, label: "Owner's lunch", calories: 700, proteinG: 40, carbsG: 80, fatG: 20 });

  const seen = await other.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY });
  assert.deepEqual(seen.targets, { steps: null, calories: null, proteinG: null, carbsG: null, fatG: null });
  assert.deepEqual(seen.days, [{ date: DAILY_TODAY, steps: null, stepsSource: null, nutrition: null }]);
  assert.deepEqual(await other.getFoodEntries(DAILY_TODAY), []);

  await assert.rejects(other.updateFoodEntry(ownersMeal.id, { calories: 1 }), /not found/i);
  await assert.rejects(other.deleteFoodEntry(ownersMeal.id), /not found/i);
  await other.setSteps({ date: DAILY_TODAY, steps: 100, source: "manual" });
  await other.setTargets({ steps: 5000 });
  const othersMeal = await other.addFoodEntry({ date: DAILY_TODAY, label: "Other's lunch", calories: 300, proteinG: 10, carbsG: 30, fatG: 5 });

  const ownerNow = await owner.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY });
  assert.deepEqual(ownerNow.targets, { steps: 10_000, calories: 2200, proteinG: null, carbsG: null, fatG: null });
  assert.deepEqual(ownerNow.days[0], { date: DAILY_TODAY, steps: 8000, stepsSource: "manual", nutrition: { calories: 700, proteinG: 40, carbsG: 80, fatG: 20, entryCount: 1 } });
  assert.deepEqual(await owner.getFoodEntries(DAILY_TODAY), [ownersMeal]);
  await assert.rejects(owner.deleteFoodEntry(othersMeal.id), /not found/i);

  const ownerToken = await owner.createIngestToken();
  const otherToken = await other.createIngestToken();
  assert.equal(await owner.resolveIngestToken(ownerToken), TEST_USER_ID);
  assert.equal(await owner.resolveIngestToken(otherToken), OTHER_USER_ID, "a token names only its own profile, whoever asks");
  await other.createIngestToken();
  assert.equal(await owner.resolveIngestToken(ownerToken), TEST_USER_ID, "replacing one profile's token leaves the other's alone");
}));

test("daily numbers: an unknown or malformed profile id is refused before any query", options, () => scenario(async (_repository, sql) => {
  await assert.rejects(hosted.getDailyNumbers("not-a-uuid", { from: DAILY_TODAY, to: DAILY_TODAY }, { sql }), /profile id is required/);
  await assert.rejects(hosted.addFoodEntry("00000000-0000-4000-8000-00000000dead", { label: "x", calories: 1, proteinG: 0, carbsG: 0, fatG: 0 }, { sql }), /foreign key/);
}));

// ---------------------------------------------------------------------------
// GET /api/daily read contract: bounded statements, no writes.
// ---------------------------------------------------------------------------

/** One set-based statement: requested dates, steps, summed food and targets together. */
const DAILY_READ_BUDGET = 1;

function trackedSql(sql: Sql, statements: string[]): ProductionRootSql {
  const base = sql as unknown as ProductionRootSql;
  const wrap = (source: ProductionQuerySql): ProductionQuerySql => {
    const tracked = (async (template: TemplateStringsArray, ...parameters: readonly unknown[]) => {
      statements.push(template.join("$parameter"));
      return source(template, ...parameters);
    }) as ProductionQuerySql;
    tracked.array = source.array.bind(source);
    return tracked;
  };
  const root = wrap(base) as ProductionRootSql;
  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>): Promise<T> => {
    statements.push("begin");
    return base.begin((transaction) => run(wrap(transaction)));
  };
  return root;
}

async function dailySnapshot(sql: Sql): Promise<string> {
  const [row] = await sql`
    select jsonb_build_object(
      'targets',(select coalesce(jsonb_agg(to_jsonb(t) order by t.user_id),'[]'::jsonb) from daily_targets t),
      'steps',(select coalesce(jsonb_agg(to_jsonb(s) order by s.user_id,s.date),'[]'::jsonb) from daily_steps s),
      'food',(select coalesce(jsonb_agg(to_jsonb(f) order by f.user_id,f.id),'[]'::jsonb) from food_entries f),
      'tokens',(select coalesce(jsonb_agg(to_jsonb(i) order by i.user_id),'[]'::jsonb) from ingest_tokens i)
    ) as state
  ` as Array<{ state: unknown }>;
  return JSON.stringify(row?.state);
}

function assertReadOnly(statements: string[]): void {
  assert.deepEqual(statements.filter((statement) => /\b(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(statement)), []);
  assert.equal(statements.includes("begin"), false);
}

test("GET /api/daily read: the statement count is the same for 1 or 14 days and 0 or many entries, and nothing is written", options, () => scenario(async (repository, sql) => {
  const from = addCalendarDays(DAILY_TODAY, -13);
  const sparseStatements: string[] = [];
  const labels: string[] = [];
  const sparse = await hosted.getDailyNumbers(OTHER_USER_ID, { from: DAILY_TODAY, to: DAILY_TODAY }, { sql: trackedSql(sql, sparseStatements), onQuery: (label) => labels.push(label) });
  assert.equal(sparse.days.length, 1);

  await repository.setTargets({ steps: 10_000, calories: 2200, proteinG: 150, carbsG: 250, fatG: 70 });
  for (let index = 0; index < 14; index += 1) {
    const date = addCalendarDays(from, index);
    await repository.setSteps({ date, steps: 6000 + index, source: "automation" });
    for (let meal = 0; meal < 5; meal += 1) await repository.addFoodEntry({ date, label: `Meal ${meal}`, calories: 400, proteinG: 30.5, carbsG: 40, fatG: 12.1 });
  }
  // The other profile's rows must not change the count either.
  await repositoryFor(sql, TEST_USER_ID).addFoodEntry({ date: DAILY_TODAY, label: "Owner", calories: 1, proteinG: 0, carbsG: 0, fatG: 0 });
  const before = await dailySnapshot(sql);

  const denseStatements: string[] = [];
  const dense = await hosted.getDailyNumbers(OTHER_USER_ID, { from, to: DAILY_TODAY }, { sql: trackedSql(sql, denseStatements), onQuery: (label) => labels.push(label) });
  assert.equal(dense.days.length, 14);
  assert.ok(dense.days.every((day) => day.nutrition?.entryCount === 5 && day.nutrition.calories === 2000 && day.nutrition.proteinG === 152.5 && day.nutrition.fatG === 60.5));
  assert.deepEqual(dense.days.map((day) => day.steps), Array.from({ length: 14 }, (_, index) => 6000 + index));

  assert.equal(sparseStatements.length, denseStatements.length, "cardinality must not change the statement count");
  assert.ok(denseStatements.length <= DAILY_READ_BUDGET, `GET /api/daily used ${denseStatements.length} statements; budget ${DAILY_READ_BUDGET}`);
  assert.deepEqual(labels, ["daily-read", "daily-read"]);
  assertReadOnly([...sparseStatements, ...denseStatements]);
  assert.equal(await dailySnapshot(sql), before, "durable tables are unchanged by the read");

  const entriesStatements: string[] = [];
  assert.equal((await hosted.getFoodEntries(OTHER_USER_ID, DAILY_TODAY, { sql: trackedSql(sql, entriesStatements) })).length, 5);
  assert.equal(entriesStatements.length, 1);
  assertReadOnly(entriesStatements);
  assert.equal(await dailySnapshot(sql), before);
}));
