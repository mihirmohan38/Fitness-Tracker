/**
 * Daily numbers: steps and nutrition totals against personal targets.
 * Shapes shared by the server, the MCP tools and the browser. See
 * docs/DAILY-NUMBERS.md.
 */

/** Who recorded a day's steps: the person in the app, their AI assistant, or the iPhone automation. */
export type StepsSource = "manual" | "assistant" | "automation";

export const STEPS_SOURCES: readonly StepsSource[] = ["manual", "assistant", "automation"];

/** Personal daily targets. Each is optional: null means "no target". */
export interface DailyTargets {
  steps: number | null;
  calories: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
}

/** The sum of one day's food entries. Never stored; always computed from the entries. */
export interface DailyNutrition {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  entryCount: number;
}

export interface DailyNumbersDay {
  date: string;
  steps: number | null;
  stepsSource: StepsSource | null;
  /** Null when no food was logged that day. */
  nutrition: DailyNutrition | null;
}

export interface DailyNumbersResponse {
  from: string;
  to: string;
  targets: DailyTargets;
  /** Every date from `from` to `to`, in order, including dates with nothing recorded. */
  days: DailyNumbersDay[];
}

export interface FoodEntry {
  id: number;
  date: string;
  label: string;
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  createdAt: string;
}

export interface StepsRecord {
  date: string;
  steps: number;
  source: StepsSource;
}

export interface DeletedFoodEntry {
  deleted: true;
  id: number;
}

export const EMPTY_TARGETS: DailyTargets = { steps: null, calories: null, proteinG: null, carbsG: null, fatG: null };
