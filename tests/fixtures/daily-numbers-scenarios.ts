import assert from "node:assert/strict";

import type { DailyNumbersResponse, DailyTargets, DeletedFoodEntry, FoodEntry, StepsRecord } from "@/lib/daily-numbers";
import { addCalendarDays } from "@/lib/week-schedule";

/** The "today" every scenario runs on (TRAINING_LOG_TEST_TODAY). */
export const DAILY_TODAY = "2026-12-13";

/**
 * The daily-numbers operations for one profile, so the same behaviour is
 * asserted for SQLite and PostgreSQL. Inputs are `unknown` because each
 * repository validates what it is given.
 */
export interface DailyNumbersRepository {
  profileId: string;
  getDailyNumbers(range: { from: string; to: string }): Promise<DailyNumbersResponse>;
  getFoodEntries(date: string): Promise<FoodEntry[]>;
  setTargets(input: unknown): Promise<DailyTargets>;
  setSteps(input: unknown): Promise<StepsRecord>;
  addFoodEntry(input: unknown): Promise<FoodEntry>;
  updateFoodEntry(id: number, input: unknown): Promise<FoodEntry>;
  deleteFoodEntry(id: number): Promise<DeletedFoodEntry>;
  createIngestToken(): Promise<string>;
  resolveIngestToken(token: string): Promise<string | null>;
  /** Test-only: the stored last_used_at of this profile's token, as an ISO string. */
  ingestTokenLastUsed(): Promise<string | null>;
  /** Test-only: every stored token hash, to prove the token itself is never stored. */
  storedTokenHashes(): Promise<string[]>;
}

const day = (response: DailyNumbersResponse, date: string) => {
  const found = response.days.find((candidate) => candidate.date === date);
  assert.ok(found, `no row for ${date}`);
  return found;
};

const meal = (overrides: Record<string, unknown> = {}) => ({ date: DAILY_TODAY, label: "Chicken rice bowl", calories: 650, proteinG: 42.5, carbsG: 70, fatG: 18.2, ...overrides });

export async function nutritionTotalsAreTheSumOfTheDaysEntries(repository: DailyNumbersRepository): Promise<void> {
  const yesterday = addCalendarDays(DAILY_TODAY, -1);
  const first = await repository.addFoodEntry(meal({ label: "  Oats with berries  ", calories: 420, proteinG: 15.5, carbsG: 60.1, fatG: 9.9 }));
  const second = await repository.addFoodEntry(meal({ label: "Chicken rice bowl", calories: 650, proteinG: 42.3, carbsG: 70, fatG: 18.2 }));
  const third = await repository.addFoodEntry(meal({ label: "Apple", calories: 95, proteinG: 0.1, carbsG: 25, fatG: 0.3 }));
  await repository.addFoodEntry(meal({ date: yesterday, label: "Pizza", calories: 900, proteinG: 35, carbsG: 100, fatG: 38 }));

  assert.equal(first.label, "Oats with berries");
  assert.equal(first.date, DAILY_TODAY);
  assert.ok(Number.isInteger(first.id) && first.id > 0);
  assert.ok(second.id > first.id && third.id > second.id);
  assert.match(first.createdAt, /^\d{4}-\d{2}-\d{2}T/);

  const numbers = await repository.getDailyNumbers({ from: yesterday, to: DAILY_TODAY });
  assert.deepEqual(numbers.days.map((entry) => entry.date), [yesterday, DAILY_TODAY]);
  assert.deepEqual(day(numbers, DAILY_TODAY).nutrition, { calories: 1165, proteinG: 57.9, carbsG: 155.1, fatG: 28.4, entryCount: 3 });
  assert.deepEqual(day(numbers, yesterday).nutrition, { calories: 900, proteinG: 35, carbsG: 100, fatG: 38, entryCount: 1 });

  const entries = await repository.getFoodEntries(DAILY_TODAY);
  assert.deepEqual(entries.map((entry) => entry.id), [first.id, second.id, third.id], "oldest first");
  assert.deepEqual(entries[1], second);
  assert.deepEqual(await repository.getFoodEntries(addCalendarDays(DAILY_TODAY, -5)), []);
}

export async function correctingAnEntryChangesTheTotals(repository: DailyNumbersRepository): Promise<void> {
  const keep = await repository.addFoodEntry(meal({ calories: 500, proteinG: 30, carbsG: 50, fatG: 10 }));
  const fix = await repository.addFoodEntry(meal({ label: "Burrito", calories: 1000, proteinG: 40, carbsG: 120, fatG: 35 }));

  const updated = await repository.updateFoodEntry(fix.id, { calories: 800, label: "Half a burrito" });
  assert.deepEqual(updated, { ...fix, calories: 800, label: "Half a burrito" });
  assert.deepEqual(day(await repository.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY }), DAILY_TODAY).nutrition, { calories: 1300, proteinG: 70, carbsG: 170, fatG: 45, entryCount: 2 });

  const yesterday = addCalendarDays(DAILY_TODAY, -1);
  const moved = await repository.updateFoodEntry(fix.id, { date: yesterday });
  assert.equal(moved.date, yesterday);
  const afterMove = await repository.getDailyNumbers({ from: yesterday, to: DAILY_TODAY });
  assert.equal(day(afterMove, DAILY_TODAY).nutrition?.calories, 500);
  assert.equal(day(afterMove, yesterday).nutrition?.calories, 800);

  assert.deepEqual(await repository.deleteFoodEntry(fix.id), { deleted: true, id: fix.id });
  const afterDelete = await repository.getDailyNumbers({ from: yesterday, to: DAILY_TODAY });
  assert.equal(day(afterDelete, yesterday).nutrition, null, "a day whose last entry is deleted has no nutrition");
  assert.deepEqual(day(afterDelete, DAILY_TODAY).nutrition, { calories: 500, proteinG: 30, carbsG: 50, fatG: 10, entryCount: 1 });

  await assert.rejects(repository.updateFoodEntry(fix.id, { calories: 1 }), /not found/i);
  await assert.rejects(repository.deleteFoodEntry(fix.id), /not found/i);
  await assert.rejects(repository.deleteFoodEntry(999_999), /not found/i);
  await assert.rejects(repository.updateFoodEntry(keep.id, {}), { name: "ZodError" });
  await assert.rejects(repository.updateFoodEntry(keep.id, { calories: -1 }), { name: "ZodError" });
}

export async function stepsForADayAreReplacedNotAdded(repository: DailyNumbersRepository): Promise<void> {
  assert.deepEqual(await repository.setSteps({ date: DAILY_TODAY, steps: 5000, source: "manual" }), { date: DAILY_TODAY, steps: 5000, source: "manual" });
  assert.deepEqual(await repository.setSteps({ date: DAILY_TODAY, steps: 7200, source: "automation" }), { date: DAILY_TODAY, steps: 7200, source: "automation" });
  // The date defaults to the profile's today.
  assert.deepEqual(await repository.setSteps({ steps: 7300, source: "assistant" }), { date: DAILY_TODAY, steps: 7300, source: "assistant" });
  const today = day(await repository.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY }), DAILY_TODAY);
  assert.equal(today.steps, 7300);
  assert.equal(today.stepsSource, "assistant");

  await repository.setSteps({ date: DAILY_TODAY, steps: 0, source: "manual" });
  assert.equal(day(await repository.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY }), DAILY_TODAY).steps, 0, "zero is a value, not a gap");

  for (const input of [{ steps: -1, source: "manual" }, { steps: 200_001, source: "manual" }, { steps: 10.5, source: "manual" }, { steps: 100, source: "watch" }, { steps: "100", source: "manual" }, { steps: 100, source: "manual", userId: "x" }]) {
    await assert.rejects(repository.setSteps(input), { name: "ZodError" }, JSON.stringify(input));
  }
}

export async function targetsArePartiallyUpdatedAndCanBeCleared(repository: DailyNumbersRepository): Promise<void> {
  const none = { steps: null, calories: null, proteinG: null, carbsG: null, fatG: null };
  assert.deepEqual((await repository.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY })).targets, none);

  assert.deepEqual(await repository.setTargets({ steps: 10_000, calories: 2200 }), { ...none, steps: 10_000, calories: 2200 });
  assert.deepEqual(await repository.setTargets({ proteinG: 150, fatG: 70 }), { ...none, steps: 10_000, calories: 2200, proteinG: 150, fatG: 70 });
  assert.deepEqual(await repository.setTargets({ calories: null }), { ...none, steps: 10_000, proteinG: 150, fatG: 70 });
  assert.deepEqual((await repository.getDailyNumbers({ from: DAILY_TODAY, to: DAILY_TODAY })).targets, { ...none, steps: 10_000, proteinG: 150, fatG: 70 });

  for (const input of [{}, { steps: -1 }, { steps: 200_001 }, { calories: 20_001 }, { proteinG: 2001 }, { carbsG: 1.5 }, { water: 2 }, { steps: "10000" }]) {
    await assert.rejects(repository.setTargets(input), { name: "ZodError" }, JSON.stringify(input));
  }
}

export async function datesWithNothingRecordedAreReturnedAsGaps(repository: DailyNumbersRepository): Promise<void> {
  const from = addCalendarDays(DAILY_TODAY, -2);
  const middle = addCalendarDays(DAILY_TODAY, -1);
  await repository.setSteps({ date: middle, steps: 9000, source: "manual" });
  const numbers = await repository.getDailyNumbers({ from, to: DAILY_TODAY });
  assert.equal(numbers.from, from);
  assert.equal(numbers.to, DAILY_TODAY);
  assert.deepEqual(numbers.days, [
    { date: from, steps: null, stepsSource: null, nutrition: null },
    { date: middle, steps: 9000, stepsSource: "manual", nutrition: null },
    { date: DAILY_TODAY, steps: null, stepsSource: null, nutrition: null },
  ]);

  // Reads may look ahead (the weekly review shows the whole week) and back; only the span is limited.
  const fortnight = await repository.getDailyNumbers({ from: DAILY_TODAY, to: addCalendarDays(DAILY_TODAY, 13) });
  assert.equal(fortnight.days.length, 14);
  for (const range of [{ from: DAILY_TODAY, to: addCalendarDays(DAILY_TODAY, 14) }, { from: DAILY_TODAY, to: middle }, { from: "2026-02-30", to: "2026-03-01" }, { from: "yesterday", to: DAILY_TODAY }]) {
    await assert.rejects(repository.getDailyNumbers(range), { name: "ZodError" }, JSON.stringify(range));
  }
}

export async function writesOutsideTheDateWindowAreRefused(repository: DailyNumbersRepository): Promise<void> {
  const tomorrow = addCalendarDays(DAILY_TODAY, 1);
  const oldest = addCalendarDays(DAILY_TODAY, -400);
  assert.equal((await repository.setSteps({ date: tomorrow, steps: 1, source: "manual" })).date, tomorrow);
  assert.equal((await repository.setSteps({ date: oldest, steps: 1, source: "manual" })).date, oldest);
  const entry = await repository.addFoodEntry(meal({ date: oldest }));

  const outOfRange = { name: "DateOutOfRangeError", code: "DATE_OUT_OF_RANGE" };
  await assert.rejects(repository.setSteps({ date: addCalendarDays(DAILY_TODAY, 2), steps: 1, source: "manual" }), outOfRange);
  await assert.rejects(repository.setSteps({ date: addCalendarDays(DAILY_TODAY, -401), steps: 1, source: "manual" }), outOfRange);
  await assert.rejects(repository.addFoodEntry(meal({ date: addCalendarDays(DAILY_TODAY, 2) })), outOfRange);
  await assert.rejects(repository.updateFoodEntry(entry.id, { date: addCalendarDays(DAILY_TODAY, -401) }), outOfRange);
  await assert.rejects(repository.setSteps({ date: "2026-02-30", steps: 1, source: "manual" }), { name: "ZodError" });
  await assert.rejects(repository.addFoodEntry(meal({ date: "13/12/2026" })), { name: "ZodError" });
  assert.equal((await repository.getFoodEntries(oldest)).length, 1, "a refused update changes nothing");
}

export async function foodEntriesAreValidated(repository: DailyNumbersRepository): Promise<void> {
  const invalid = [
    meal({ label: "" }), meal({ label: "   " }), meal({ label: "x".repeat(201) }),
    meal({ calories: 10.5 }), meal({ calories: -1 }), meal({ calories: 10_001 }),
    meal({ proteinG: 12.25 }), meal({ carbsG: -0.1 }), meal({ fatG: 1000.1 }),
    meal({ proteinG: undefined }), meal({ photo: "data:image/png" }),
  ];
  for (const input of invalid) await assert.rejects(repository.addFoodEntry(input), { name: "ZodError" }, JSON.stringify(input));
  assert.deepEqual(await repository.getFoodEntries(DAILY_TODAY), [], "a refused entry writes nothing");
  // The date defaults to the profile's today; the largest values are accepted.
  const entry = await repository.addFoodEntry({ label: "x".repeat(200), calories: 10_000, proteinG: 1000, carbsG: 0, fatG: 0.5 });
  assert.equal(entry.date, DAILY_TODAY);
  assert.equal(entry.proteinG, 1000);
}

export async function anIngestTokenResolvesToItsProfileUntilReplaced(repository: DailyNumbersRepository): Promise<void> {
  const first = await repository.createIngestToken();
  assert.match(first, /^tl_ingest_[A-Za-z0-9_-]{43}$/);
  assert.equal(await repository.ingestTokenLastUsed(), null);

  assert.equal(await repository.resolveIngestToken(first), repository.profileId);
  const used = await repository.ingestTokenLastUsed();
  assert.ok(used, "last_used_at is set on use");
  await new Promise((resolve) => setTimeout(resolve, 15));
  await repository.resolveIngestToken(first);
  const usedAgain = await repository.ingestTokenLastUsed();
  assert.ok(usedAgain && usedAgain > used, "last_used_at moves forward on each use");

  const hashes = await repository.storedTokenHashes();
  assert.equal(hashes.length, 1);
  assert.match(hashes[0], /^[0-9a-f]{64}$/);
  assert.ok(!hashes.some((hash) => first.includes(hash) || hash.includes(first.slice(10))), "only a hash is stored");

  const second = await repository.createIngestToken();
  assert.notEqual(second, first);
  assert.equal(await repository.resolveIngestToken(first), null, "a replaced token stops working");
  assert.equal(await repository.resolveIngestToken(second), repository.profileId);
  assert.equal((await repository.storedTokenHashes()).length, 1, "one token per profile");

  for (const junk of ["", "tl_ingest_", `${second}x`, second.replace("tl_ingest_", "tl_other_"), second.slice(0, -1), "Bearer x"]) {
    assert.equal(await repository.resolveIngestToken(junk), null, junk);
  }
}
