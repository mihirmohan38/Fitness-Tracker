import { afterEach, beforeEach, describe, test } from "node:test";

import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { adjustWeek, getHistory, getToday, getWeekSchedule, mutateBlock, publishProgram } from "@/lib/server/training-data";

import {
  aDayOnAnotherPlanCannotBeSwappedOrUndone,
  aFixedRotationDayShowsTheSameVariantInTheWeekAndToday,
  aPlanReadFromTheAppCanBeSavedAgain,
  aRevisionStartingLaterKeepsEarlierDaysOnTheOldPlan,
  customPlanRunsOnItsOwnDays,
  everyWorkoutOfAPlanCanBeStarted,
  revisingAPlanKeepsRecordedDaysAndUpdatesUntouchedOnes,
  swapsFollowThePlansMovementRules,
  threeWayRotationAdvancesOnCompletion,
  type PlanRepository,
} from "../fixtures/custom-plan-scenarios";

describe("a custom plan on SQLite", () => {
  let db: TrainingDatabase;
  let repository: PlanRepository;

  beforeEach(() => {
    process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
    db = createDatabase(":memory:");
    migrate(db);
    seed(db); // Block 1 is active first, as on an existing installation.
    repository = {
      publish: async (plan) => publishProgram(plan, db),
      today: async (date) => getToday(date, db),
      mutate: async (blockId, input) => mutateBlock(blockId, input, db),
      week: async (weekStart) => getWeekSchedule(weekStart, db),
      adjust: async (input) => adjustWeek(input, db),
      history: async () => getHistory({}, db),
    };
  });

  afterEach(() => {
    closeDatabase(db);
    delete process.env.TRAINING_LOG_TEST_TODAY;
  });

  test("runs on its own days with its own workouts", () => customPlanRunsOnItsOwnDays(repository));
  test("a three-way rotation advances on completion and wraps", () => threeWayRotationAdvancesOnCompletion(repository));
  test("week swaps follow the plan's movement rules", () => swapsFollowThePlansMovementRules(repository));
  test("revising a plan keeps recorded days and updates untouched ones", () => revisingAPlanKeepsRecordedDaysAndUpdatesUntouchedOnes(repository));
  test("every workout of a plan can be started", () => everyWorkoutOfAPlanCanBeStarted(repository));
  test("a fixed rotation day shows the same variant in the week and on Today", () => aFixedRotationDayShowsTheSameVariantInTheWeekAndToday(repository));
  test("a revision starting later keeps earlier days on the old plan", () => aRevisionStartingLaterKeepsEarlierDaysOnTheOldPlan(repository));
  test("a day on another plan cannot be swapped or undone", () => aDayOnAnotherPlanCannotBeSwappedOrUndone(repository));
  test("a plan read from the app can be saved again", () => aPlanReadFromTheAppCanBeSavedAgain(repository));
});
