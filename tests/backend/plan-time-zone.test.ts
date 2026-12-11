import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { closeDatabase, createDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";
import { getPlanTimeZone, getTodayDate, publishProgram } from "@/lib/server/training-data";

import { customPlanInput } from "../fixtures/custom-plan";

let db: TrainingDatabase;
const dateIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const programRows = () => JSON.stringify(db.$client.prepare("select * from programs order by id").all());

beforeEach(() => {
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  db = createDatabase(":memory:");
  migrate(db);
});

afterEach(() => {
  closeDatabase(db);
  delete process.env.TRAINING_LOG_TEST_TODAY;
});

test("pages get the active plan's time zone, Chicago when there is no plan", () => {
  assert.equal(getPlanTimeZone(db), "America/Chicago", "no plan yet");
  seed(db);
  assert.equal(getPlanTimeZone(db), "America/Chicago", "Block 1");
  publishProgram(customPlanInput, db);
  const before = programRows();
  assert.equal(getPlanTimeZone(db), "Asia/Singapore");
  assert.equal(programRows(), before, "reading the zone writes nothing");
});

test("MCP's today is the real date in the plan's zone, not the test pin", () => {
  seed(db);
  publishProgram(customPlanInput, db);
  assert.equal(getTodayDate(db), dateIn("Asia/Singapore"));
});
