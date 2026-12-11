/**
 * Formatting for the daily numbers on Today and in the weekly Review. Pure, so
 * the rules for what is shown are tested without a browser.
 */
import type { DailyNumbersDay, DailyNumbersResponse, DailyTargets } from "@/lib/daily-numbers";

const GAP = "—";
const MAX_STEPS = 200_000;

const counts = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const grams = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export function formatCount(value: number): string {
  return counts.format(value);
}

export function formatGrams(value: number): string {
  return grams.format(value);
}

const shown = (value: number | null, format: (value: number) => string): string => (value === null ? GAP : format(value));

/** "7,200 / 10,000", "7,200" or "— / 10,000"; null when there is neither a value nor a target. */
function againstTarget(value: number | null, target: number | null, format: (value: number) => string): string | null {
  if (value === null && target === null) return null;
  return target === null ? format(value!) : `${shown(value, format)} / ${format(target)}`;
}

interface LinePart {
  value: (day: DailyNumbersDay) => number | null;
  target: (targets: DailyTargets) => number | null;
  format: (value: number) => string;
  text: (figures: string) => string;
}

const LINE_PARTS: readonly LinePart[] = [
  { value: (day) => day.steps, target: (targets) => targets.steps, format: formatCount, text: (figures) => `Steps ${figures}` },
  { value: (day) => day.nutrition?.calories ?? null, target: (targets) => targets.calories, format: formatCount, text: (figures) => `${figures} kcal` },
  { value: (day) => day.nutrition?.proteinG ?? null, target: (targets) => targets.proteinG, format: formatGrams, text: (figures) => `Protein ${figures} g` },
  { value: (day) => day.nutrition?.carbsG ?? null, target: (targets) => targets.carbsG, format: formatGrams, text: (figures) => `Carbs ${figures} g` },
  { value: (day) => day.nutrition?.fatG ?? null, target: (targets) => targets.fatG, format: formatGrams, text: (figures) => `Fat ${figures} g` },
];

const anyTarget = (targets: DailyTargets): boolean => Object.values(targets).some((target) => target !== null);
const anyValue = (day: DailyNumbersDay): boolean => day.steps !== null || day.nutrition !== null;

/** Today shows the line only when the profile has a target or something was recorded that day. */
export function hasDailyNumbers(day: DailyNumbersDay | null | undefined, targets: DailyTargets): boolean {
  return Boolean(day) && (anyTarget(targets) || anyValue(day!));
}

/** "Steps 7,200 / 10,000 · 1,850 / 2,200 kcal · Protein 110 / 150 g": only parts with a value or a target. */
export function dailyLine(day: DailyNumbersDay, targets: DailyTargets): string {
  return LINE_PARTS.flatMap((part) => {
    const figures = againstTarget(part.value(day), part.target(targets), part.format);
    return figures === null ? [] : [part.text(figures)];
  }).join(" · ");
}

export interface DailyTableCells {
  steps: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
}

export interface DailyTable {
  rows: Array<DailyTableCells & { date: string }>;
  targets: DailyTableCells;
}

/** The Review table: a row per day with dashes for gaps, then the targets. Null when the range has no target and no value. */
export function dailyTable(response: DailyNumbersResponse | null | undefined): DailyTable | null {
  if (!response || (!anyTarget(response.targets) && !response.days.some(anyValue))) return null;
  const { targets } = response;
  return {
    rows: response.days.map((day) => ({
      date: day.date,
      steps: shown(day.steps, formatCount),
      calories: shown(day.nutrition?.calories ?? null, formatCount),
      protein: shown(day.nutrition?.proteinG ?? null, formatGrams),
      carbs: shown(day.nutrition?.carbsG ?? null, formatGrams),
      fat: shown(day.nutrition?.fatG ?? null, formatGrams),
    })),
    targets: {
      steps: shown(targets.steps, formatCount),
      calories: shown(targets.calories, formatCount),
      protein: shown(targets.proteinG, formatGrams),
      carbs: shown(targets.carbsG, formatGrams),
      fat: shown(targets.fatG, formatGrams),
    },
  };
}

/** A hand-entered step count: digits, optionally grouped with commas. */
export function parseStepsInput(text: string): { steps: number } | { error: string } {
  const cleaned = text.trim().replaceAll(",", "");
  const steps = /^\d+$/.test(cleaned) ? Number(cleaned) : Number.NaN;
  if (!Number.isInteger(steps) || steps > MAX_STEPS) return { error: `Enter a whole number from 0 to ${formatCount(MAX_STEPS)}.` };
  return { steps };
}

/** "Sun 13": a compact day label for the Review table. */
export function shortDayLabel(date: string): string {
  const day = new Date(`${date}T12:00:00Z`);
  return `${new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(day)} ${day.getUTCDate()}`;
}
