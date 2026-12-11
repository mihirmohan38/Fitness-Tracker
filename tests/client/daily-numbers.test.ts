import assert from "node:assert/strict";
import test from "node:test";

import type { DailyNumbersDay, DailyNumbersResponse, DailyTargets } from "@/lib/daily-numbers";
import { dailyLine, dailyTable, formatCount, formatGrams, hasDailyNumbers, parseStepsInput, shortDayLabel } from "@/lib/client/daily-numbers";

const none: DailyTargets = { steps: null, calories: null, proteinG: null, carbsG: null, fatG: null };
const gap = (date: string): DailyNumbersDay => ({ date, steps: null, stepsSource: null, nutrition: null });
const full: DailyNumbersDay = { date: "2026-12-13", steps: 7200, stepsSource: "automation", nutrition: { calories: 1850, proteinG: 110, carbsG: 201.5, fatG: 60, entryCount: 3 } };

test("numbers use grouped digits and grams keep at most one decimal", () => {
  assert.equal(formatCount(7200), "7,200");
  assert.equal(formatCount(10_000), "10,000");
  assert.equal(formatCount(0), "0");
  assert.equal(formatGrams(110), "110");
  assert.equal(formatGrams(57.9), "57.9");
  assert.equal(formatGrams(1234.5), "1,234.5");
});

test("the Today line shows each number against its target", () => {
  const targets = { steps: 10_000, calories: 2200, proteinG: 150, carbsG: null, fatG: null };
  const day = { ...full, nutrition: { calories: 1850, proteinG: 110, carbsG: 0, fatG: 0, entryCount: 2 } };
  assert.equal(dailyLine({ ...day, nutrition: null, steps: 7200 }, { ...targets, carbsG: null }), "Steps 7,200 / 10,000 · — / 2,200 kcal · Protein — / 150 g");
  assert.equal(dailyLine(day, targets), "Steps 7,200 / 10,000 · 1,850 / 2,200 kcal · Protein 110 / 150 g · Carbs 0 g · Fat 0 g");
});

test("the Today line shows only the parts that have a target or a value", () => {
  assert.equal(dailyLine(gap("2026-12-13"), { ...none, steps: 10_000 }), "Steps — / 10,000");
  assert.equal(dailyLine({ ...gap("2026-12-13"), steps: 4321, stepsSource: "manual" }, none), "Steps 4,321");
  assert.equal(dailyLine({ ...full, steps: null, stepsSource: null }, none), "1,850 kcal · Protein 110 g · Carbs 201.5 g · Fat 60 g");
  assert.equal(dailyLine(gap("2026-12-13"), { ...none, fatG: 70 }), "Fat — / 70 g");
  assert.equal(dailyLine(gap("2026-12-13"), none), "");
});

test("the Today line appears only with a target or a recorded value", () => {
  assert.equal(hasDailyNumbers(gap("2026-12-13"), none), false);
  assert.equal(hasDailyNumbers(gap("2026-12-13"), { ...none, calories: 2000 }), true);
  assert.equal(hasDailyNumbers({ ...gap("2026-12-13"), steps: 0, stepsSource: "manual" }, none), true, "zero steps is a value");
  assert.equal(hasDailyNumbers(full, none), true);
  assert.equal(hasDailyNumbers(null, none), false);
});

test("the Review table has a row per day with dashes for gaps, then the targets", () => {
  const response: DailyNumbersResponse = { from: "2026-12-12", to: "2026-12-13", targets: { ...none, steps: 10_000, proteinG: 150 }, days: [gap("2026-12-12"), full] };
  const table = dailyTable(response);
  assert.ok(table);
  assert.deepEqual(table.rows, [
    { date: "2026-12-12", steps: "—", calories: "—", protein: "—", carbs: "—", fat: "—" },
    { date: "2026-12-13", steps: "7,200", calories: "1,850", protein: "110", carbs: "201.5", fat: "60" },
  ]);
  assert.deepEqual(table.targets, { steps: "10,000", calories: "—", protein: "150", carbs: "—", fat: "—" });
});

test("the Review table is left out when the range has no target and no value", () => {
  assert.equal(dailyTable({ from: "2026-12-12", to: "2026-12-13", targets: none, days: [gap("2026-12-12"), gap("2026-12-13")] }), null);
  assert.ok(dailyTable({ from: "2026-12-12", to: "2026-12-12", targets: { ...none, carbsG: 200 }, days: [gap("2026-12-12")] }));
  assert.equal(dailyTable(null), null);
});

test("hand-entered steps must be a whole number from 0 to 200,000", () => {
  assert.deepEqual(parseStepsInput("7200"), { steps: 7200 });
  assert.deepEqual(parseStepsInput(" 10,432 "), { steps: 10_432 });
  assert.deepEqual(parseStepsInput("0"), { steps: 0 });
  for (const input of ["", "  ", "-1", "12.5", "abc", "200001", "1e4"]) {
    const result = parseStepsInput(input);
    assert.ok("error" in result, input);
    assert.match(result.error, /whole number/);
  }
});

test("Review rows are labelled with a short weekday and day of the month", () => {
  assert.equal(shortDayLabel("2026-12-13"), "Sun 13");
  assert.equal(shortDayLabel("2027-01-01"), "Fri 1");
});
