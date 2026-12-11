/**
 * Validation for daily numbers, shared by both repositories, the API routes
 * and the MCP tools. Every input is parsed here before it reaches storage.
 */
import { z } from "zod";

import { STEPS_SOURCES, type DailyNutrition, type DailyTargets, type StepsSource } from "@/lib/daily-numbers";
import { addCalendarDays, assertIsoDate, calendarDaysBetween } from "@/lib/week-schedule";

import { DateOutOfRangeError } from "../api";

export const DAILY_LIMITS = {
  maxSteps: 200_000,
  maxTargetCalories: 20_000,
  maxTargetMacroGrams: 2000,
  maxEntryCalories: 10_000,
  maxEntryMacroGrams: 1000,
  maxLabelLength: 200,
  maxRangeDays: 14,
  /** Writes may be dated at most this many days after the profile's today. */
  maxDaysAhead: 1,
  /** ...and at most this many days before it. */
  maxDaysBehind: 400,
} as const;

const isRealDate = (value: string): boolean => {
  try {
    assertIsoDate(value);
    return true;
  } catch {
    return false;
  }
};
const hasAtMostOneDecimal = (value: number): boolean => Math.abs(value * 10 - Math.round(value * 10)) < 1e-6;
const notEmpty = (value: object): boolean => Object.keys(value).length > 0;

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a YYYY-MM-DD date").refine(isRealDate, "must be a real calendar date");
export const stepsCountSchema = z.number().int("must be a whole number").min(0).max(DAILY_LIMITS.maxSteps);
export const stepsSourceSchema = z.enum(STEPS_SOURCES as [StepsSource, ...StepsSource[]]);
export const foodLabelSchema = z.string().trim().min(1, "must not be empty").max(DAILY_LIMITS.maxLabelLength);
export const entryCaloriesSchema = z.number().int("must be a whole number").min(0).max(DAILY_LIMITS.maxEntryCalories);
export const macroGramsSchema = z.number().min(0).max(DAILY_LIMITS.maxEntryMacroGrams).refine(hasAtMostOneDecimal, "must have at most one decimal place");
export const targetCaloriesSchema = z.number().int("must be a whole number").min(0).max(DAILY_LIMITS.maxTargetCalories);
export const targetMacroGramsSchema = z.number().int("must be a whole number").min(0).max(DAILY_LIMITS.maxTargetMacroGrams);
export const foodEntryIdSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** 1 to 14 consecutive days, inclusive. Reads may look ahead (the weekly review shows the whole week). */
export const dailyRangeSchema = z.object({ from: isoDateSchema, to: isoDateSchema }).strict().superRefine(({ from, to }, context) => {
  if (!isRealDate(from) || !isRealDate(to)) return;
  const span = calendarDaysBetween(from, to);
  if (span < 0) context.addIssue({ code: "custom", message: "must not be before `from`", path: ["to"] });
  if (span >= DAILY_LIMITS.maxRangeDays) context.addIssue({ code: "custom", message: `the range must be at most ${DAILY_LIMITS.maxRangeDays} days`, path: ["to"] });
});

/** A steps write. The date defaults to the profile's today. */
export const stepsInputSchema = z.object({ date: isoDateSchema.optional(), steps: stepsCountSchema, source: stepsSourceSchema }).strict();

/** The body of POST /api/daily/steps and POST /api/ingest/steps: the source is set by the route, never by the caller. */
export const stepsBodySchema = z.object({ date: isoDateSchema.optional(), steps: stepsCountSchema }).strict();

/** A partial targets update: omitted fields are unchanged, null clears a target. */
export const targetsInputSchema = z.object({
  steps: stepsCountSchema.nullable().optional(),
  calories: targetCaloriesSchema.nullable().optional(),
  proteinG: targetMacroGramsSchema.nullable().optional(),
  carbsG: targetMacroGramsSchema.nullable().optional(),
  fatG: targetMacroGramsSchema.nullable().optional(),
}).strict().refine(notEmpty, "give at least one target");

/** One food entry. The date defaults to the profile's today. */
export const foodEntryInputSchema = z.object({
  date: isoDateSchema.optional(),
  label: foodLabelSchema,
  calories: entryCaloriesSchema,
  proteinG: macroGramsSchema,
  carbsG: macroGramsSchema,
  fatG: macroGramsSchema,
}).strict();

/** A correction to one food entry: at least one field, none of them null. */
export const foodEntryPatchSchema = foodEntryInputSchema.partial().strict().refine(notEmpty, "give at least one field to change");

export type DailyRange = z.output<typeof dailyRangeSchema>;
export type StepsInput = z.output<typeof stepsInputSchema>;
export type TargetsInput = z.output<typeof targetsInputSchema>;
export type FoodEntryInput = z.output<typeof foodEntryInputSchema>;
export type FoodEntryPatch = z.output<typeof foodEntryPatchSchema>;

/** Refuses a write dated too far from the profile's today; returns the date to write. */
export function writableDate(date: string | undefined, today: string): string {
  const resolved = date ?? today;
  const offset = calendarDaysBetween(today, resolved);
  if (offset > DAILY_LIMITS.maxDaysAhead) throw new DateOutOfRangeError(`${resolved} is too far ahead: daily numbers can be recorded up to ${DAILY_LIMITS.maxDaysAhead} day after today (${today}).`);
  if (offset < -DAILY_LIMITS.maxDaysBehind) throw new DateOutOfRangeError(`${resolved} is too long ago: daily numbers can be recorded up to ${DAILY_LIMITS.maxDaysBehind} days before today (${today}).`);
  return resolved;
}

/** Every date of a validated range, in order. */
export function rangeDates({ from, to }: DailyRange): string[] {
  return Array.from({ length: calendarDaysBetween(from, to) + 1 }, (_, index) => addCalendarDays(from, index));
}

/** Gram sums are reported to one decimal, whatever the storage's arithmetic. */
export const roundGrams = (value: number): number => Math.round(value * 10) / 10;

export function nutritionFrom(row: { calories: unknown; proteinG: unknown; carbsG: unknown; fatG: unknown; entryCount: unknown } | undefined): DailyNutrition | null {
  if (!row || !Number(row.entryCount)) return null;
  return { calories: Number(row.calories), proteinG: roundGrams(Number(row.proteinG)), carbsG: roundGrams(Number(row.carbsG)), fatG: roundGrams(Number(row.fatG)), entryCount: Number(row.entryCount) };
}

const nullableNumber = (value: unknown): number | null => (value == null ? null : Number(value));

export function targetsFrom(row: { steps: unknown; calories: unknown; proteinG: unknown; carbsG: unknown; fatG: unknown } | undefined): DailyTargets {
  return {
    steps: nullableNumber(row?.steps),
    calories: nullableNumber(row?.calories),
    proteinG: nullableNumber(row?.proteinG),
    carbsG: nullableNumber(row?.carbsG),
    fatG: nullableNumber(row?.fatG),
  };
}

/** For an upsert that leaves omitted targets unchanged: whether each field was given, and its value. */
export function targetChanges(input: TargetsInput): { [K in keyof DailyTargets]: { given: boolean; value: number | null } } {
  const field = (key: keyof DailyTargets) => ({ given: key in input, value: input[key] ?? null });
  return { steps: field("steps"), calories: field("calories"), proteinG: field("proteinG"), carbsG: field("carbsG"), fatG: field("fatG") };
}
