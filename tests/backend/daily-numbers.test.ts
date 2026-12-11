import { afterEach, beforeEach, describe, test } from "node:test";

import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import * as local from "@/lib/server/daily-numbers/sqlite";
import { FIRST_PROFILE_ID } from "@/lib/server/runtime-mode";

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

describe("daily numbers on SQLite", () => {
  let db: TrainingDatabase;
  let repository: DailyNumbersRepository;

  beforeEach(() => {
    process.env.TRAINING_LOG_TEST_TODAY = DAILY_TODAY;
    db = createDatabase(":memory:");
    migrate(db);
    seed(db);
    repository = {
      profileId: FIRST_PROFILE_ID,
      getDailyNumbers: async (range) => local.getDailyNumbers(range, db),
      getFoodEntries: async (date) => local.getFoodEntries(date, db),
      setTargets: async (input) => local.setTargets(input, db),
      setSteps: async (input) => local.setSteps(input, db),
      addFoodEntry: async (input) => local.addFoodEntry(input, db),
      updateFoodEntry: async (id, input) => local.updateFoodEntry(id, input, db),
      deleteFoodEntry: async (id) => local.deleteFoodEntry(id, db),
      createIngestToken: async () => local.createIngestToken(db),
      resolveIngestToken: async (token) => local.resolveIngestToken(token, db),
      ingestTokenLastUsed: async () => (db.$client.prepare("select last_used_at from ingest_tokens").get() as { last_used_at: string | null } | undefined)?.last_used_at ?? null,
      storedTokenHashes: async () => (db.$client.prepare("select token_hash from ingest_tokens").all() as Array<{ token_hash: string }>).map((row) => row.token_hash),
    };
  });

  afterEach(() => {
    closeDatabase(db);
    delete process.env.TRAINING_LOG_TEST_TODAY;
  });

  test("nutrition totals are the sum of the day's entries", () => nutritionTotalsAreTheSumOfTheDaysEntries(repository));
  test("correcting or deleting an entry changes the totals", () => correctingAnEntryChangesTheTotals(repository));
  test("steps for a day are replaced, not added", () => stepsForADayAreReplacedNotAdded(repository));
  test("targets are partially updated and can be cleared", () => targetsArePartiallyUpdatedAndCanBeCleared(repository));
  test("dates with nothing recorded are returned as gaps", () => datesWithNothingRecordedAreReturnedAsGaps(repository));
  test("writes outside the date window are refused", () => writesOutsideTheDateWindowAreRefused(repository));
  test("food entries are validated", () => foodEntriesAreValidated(repository));
  test("an ingest token resolves to its profile until replaced", () => anIngestTokenResolvesToItsProfileUntilReplaced(repository));
});
