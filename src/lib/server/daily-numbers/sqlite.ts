/**
 * Daily numbers on local SQLite. One implicit profile, so no function takes a
 * user id. Behaviour matches ./postgres.ts; the shared scenarios in
 * tests/fixtures/daily-numbers-scenarios.ts run against both.
 */
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";

import { blockOnePlan, type BlockOnePlan } from "@/data/block-1";
import { getDatabase, type TrainingDatabase } from "@/db/client";
import { dailySteps, dailyTargets, foodEntries, ingestTokens, programs } from "@/db/schema";
import type { DailyNumbersResponse, DailyTargets, DeletedFoodEntry, FoodEntry, StepsRecord, StepsSource } from "@/lib/daily-numbers";
import { planToday } from "@/lib/week-schedule";

import { FIRST_PROFILE_ID } from "../runtime-mode";
import { generateIngestToken, hashIngestToken, isIngestTokenFormat, sameTokenHash } from "./ingest-token";
import {
  dailyRangeSchema,
  foodEntryIdSchema,
  foodEntryInputSchema,
  foodEntryPatchSchema,
  isoDateSchema,
  nutritionFrom,
  rangeDates,
  stepsInputSchema,
  targetChanges,
  targetsFrom,
  targetsInputSchema,
  writableDate,
} from "./validation";

/** The single row of the one-row tables (daily_targets, ingest_tokens). */
const SINGLE_ROW = 1;
const FOOD_ENTRY_NOT_FOUND = "Food entry not found.";

const readyDb = (db?: TrainingDatabase): TrainingDatabase => db ?? getDatabase();
const now = (): string => new Date().toISOString();

/** Today in the active plan's time zone; honours the test pin like every other server rule. */
function profileToday(db: TrainingDatabase): string {
  const row = db.select({ planJson: programs.planJson }).from(programs).where(eq(programs.active, true)).get();
  let plan: BlockOnePlan | null = null;
  try {
    plan = row ? JSON.parse(row.planJson) as BlockOnePlan : null;
  } catch {
    plan = blockOnePlan;
  }
  return planToday(plan);
}

const toFoodEntry = (row: typeof foodEntries.$inferSelect): FoodEntry => ({
  id: row.id, date: row.date, label: row.label, calories: row.calories, proteinG: row.proteinG, carbsG: row.carbsG, fatG: row.fatG, createdAt: row.createdAt,
});

/** Read-only. Three statements whatever the range or the number of entries. */
export function getDailyNumbers(range: unknown, suppliedDb?: TrainingDatabase): DailyNumbersResponse {
  const db = readyDb(suppliedDb);
  const { from, to } = dailyRangeSchema.parse(range);
  const targets = db.select().from(dailyTargets).where(eq(dailyTargets.id, SINGLE_ROW)).get();
  const steps = new Map(db.select().from(dailySteps).where(and(gte(dailySteps.date, from), lte(dailySteps.date, to))).all().map((row) => [row.date, row]));
  const food = new Map(db.select({
    date: foodEntries.date,
    calories: sql<number>`sum(${foodEntries.calories})`,
    proteinG: sql<number>`sum(${foodEntries.proteinG})`,
    carbsG: sql<number>`sum(${foodEntries.carbsG})`,
    fatG: sql<number>`sum(${foodEntries.fatG})`,
    entryCount: sql<number>`count(*)`,
  }).from(foodEntries).where(and(gte(foodEntries.date, from), lte(foodEntries.date, to))).groupBy(foodEntries.date).all().map((row) => [row.date, row]));
  return {
    from,
    to,
    targets: targetsFrom(targets),
    days: rangeDates({ from, to }).map((date) => {
      const stepsRow = steps.get(date);
      return { date, steps: stepsRow?.steps ?? null, stepsSource: (stepsRow?.source as StepsSource | undefined) ?? null, nutrition: nutritionFrom(food.get(date)) };
    }),
  };
}

/** Read-only. One day's entries, oldest first. */
export function getFoodEntries(date: unknown, suppliedDb?: TrainingDatabase): FoodEntry[] {
  const day = isoDateSchema.parse(date);
  return readyDb(suppliedDb).select().from(foodEntries).where(eq(foodEntries.date, day)).orderBy(asc(foodEntries.id)).all().map(toFoodEntry);
}

export function setTargets(input: unknown, suppliedDb?: TrainingDatabase): DailyTargets {
  const db = readyDb(suppliedDb);
  const changes = targetChanges(targetsInputSchema.parse(input));
  const values = { steps: changes.steps.value, calories: changes.calories.value, proteinG: changes.proteinG.value, carbsG: changes.carbsG.value, fatG: changes.fatG.value };
  const update = Object.fromEntries(Object.entries(changes).filter(([, change]) => change.given).map(([key, change]) => [key, change.value]));
  db.insert(dailyTargets).values({ id: SINGLE_ROW, ...values, updatedAt: now() })
    .onConflictDoUpdate({ target: dailyTargets.id, set: { ...update, updatedAt: now() } }).run();
  return targetsFrom(db.select().from(dailyTargets).where(eq(dailyTargets.id, SINGLE_ROW)).get());
}

export function setSteps(input: unknown, suppliedDb?: TrainingDatabase): StepsRecord {
  const db = readyDb(suppliedDb);
  const parsed = stepsInputSchema.parse(input);
  const date = writableDate(parsed.date, profileToday(db));
  db.insert(dailySteps).values({ date, steps: parsed.steps, source: parsed.source, updatedAt: now() })
    .onConflictDoUpdate({ target: dailySteps.date, set: { steps: parsed.steps, source: parsed.source, updatedAt: now() } }).run();
  return { date, steps: parsed.steps, source: parsed.source };
}

export function addFoodEntry(input: unknown, suppliedDb?: TrainingDatabase): FoodEntry {
  const db = readyDb(suppliedDb);
  const parsed = foodEntryInputSchema.parse(input);
  const date = writableDate(parsed.date, profileToday(db));
  const row = db.insert(foodEntries).values({ date, label: parsed.label, calories: parsed.calories, proteinG: parsed.proteinG, carbsG: parsed.carbsG, fatG: parsed.fatG, createdAt: now() }).returning().get();
  return toFoodEntry(row);
}

export function updateFoodEntry(id: unknown, input: unknown, suppliedDb?: TrainingDatabase): FoodEntry {
  const db = readyDb(suppliedDb);
  const entryId = foodEntryIdSchema.parse(id);
  const patch = foodEntryPatchSchema.parse(input);
  const change = { ...patch, ...(patch.date ? { date: writableDate(patch.date, profileToday(db)) } : {}) };
  const row = db.update(foodEntries).set(change).where(eq(foodEntries.id, entryId)).returning().get();
  if (!row) throw new Error(FOOD_ENTRY_NOT_FOUND);
  return toFoodEntry(row);
}

export function deleteFoodEntry(id: unknown, suppliedDb?: TrainingDatabase): DeletedFoodEntry {
  const entryId = foodEntryIdSchema.parse(id);
  const row = readyDb(suppliedDb).delete(foodEntries).where(eq(foodEntries.id, entryId)).returning({ id: foodEntries.id }).get();
  if (!row) throw new Error(FOOD_ENTRY_NOT_FOUND);
  return { deleted: true, id: row.id };
}

/** Replaces any previous token. Returns the new token; only its hash is stored. */
export function createIngestToken(suppliedDb?: TrainingDatabase): string {
  const token = generateIngestToken();
  const tokenHash = hashIngestToken(token);
  readyDb(suppliedDb).insert(ingestTokens).values({ id: SINGLE_ROW, tokenHash, createdAt: now(), lastUsedAt: null })
    .onConflictDoUpdate({ target: ingestTokens.id, set: { tokenHash, createdAt: now(), lastUsedAt: null } }).run();
  return token;
}

/** The profile a token belongs to, or null. Records the use. */
export function resolveIngestToken(token: string, suppliedDb?: TrainingDatabase): string | null {
  if (!isIngestTokenFormat(token)) return null;
  const db = readyDb(suppliedDb);
  const hash = hashIngestToken(token);
  const row = db.select({ tokenHash: ingestTokens.tokenHash }).from(ingestTokens).where(eq(ingestTokens.tokenHash, hash)).get();
  if (!row || !sameTokenHash(row.tokenHash, hash)) return null;
  db.update(ingestTokens).set({ lastUsedAt: now() }).where(eq(ingestTokens.id, SINGLE_ROW)).run();
  return FIRST_PROFILE_ID;
}
