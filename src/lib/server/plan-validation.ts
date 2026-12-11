/**
 * Validates a training plan supplied at runtime (API, operator script, MCP).
 * A plan that passes can be stored and run by either repository without any
 * of Block 1's built-in rules applying to it.
 */
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

import type { BlockOnePlan, PlanBlock } from "@/data/block-1";
import { noBaseline } from "@/data/baselines";
import type { PrescriptionActivity } from "@/lib/contracts";
import { assertIsoDate, calendarDayName } from "@/lib/week-schedule";

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const MAX_PLAN_BYTES = 200_000;

export class PlanValidationError extends Error {
  readonly code = "INVALID_PLAN";

  constructor(readonly issues: string[]) {
    super(`The plan is invalid: ${issues.slice(0, 3).join(" ")}${issues.length > 3 ? ` (and ${issues.length - 3} more)` : ""}`);
    this.name = "PlanValidationError";
  }
}

// Keys appear in ids and URLs (`<date>_<workout key>`), so they stay plain.
const key = z.string().regex(/^[a-z][a-z0-9_]{0,59}$/, "must be lowercase letters, digits or underscores, starting with a letter");
const text = (max: number) => z.string().trim().min(1).max(max);
const range = z.object({ min: z.number().finite().nonnegative(), max: z.number().finite().nonnegative() }).strict()
  .refine((value) => value.min <= value.max, "min must not exceed max");
const jsonValue: z.ZodType<unknown> = z.lazy(() => z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null(), z.array(jsonValue).max(64), z.record(z.string().max(60), jsonValue)]));
const isoDate = z.string().refine((value) => { try { assertIsoDate(value); return true; } catch { return false; } }, "must be a YYYY-MM-DD date");

const activity = z.object({
  key,
  name: text(120),
  type: z.enum(["warmup", "exercise", "intervals", "run", "sport", "skill", "class", "check_in", "flexibility", "recovery", "walk"]),
  optional: z.boolean().default(false),
  sets: range.optional(),
  reps: range.extend({ perSide: z.boolean().optional() }).optional(),
  durationSeconds: z.union([z.number().finite().positive(), range]).optional(),
  rir: range.optional(),
  restSeconds: z.number().int().min(0).max(3600).optional(),
  loadReference: z.object({
    mode: z.enum(["bodyweight", "added_weight", "external_weight", "machine_assistance", "named_band_assistance", "no_load"]),
    value: z.number().finite().nonnegative().optional(),
    valueMax: z.number().finite().nonnegative().optional(),
    unit: z.enum(["lb", "kg"]).optional(),
    label: z.string().max(120).optional(),
  }).strict().optional(),
  details: z.record(z.string().max(60), jsonValue).optional(),
  guidance: z.object({
    cues: z.array(text(300)).max(12),
    video: z.object({ title: text(200), source: text(80), url: z.url().max(500).refine((value) => value.startsWith("https://"), "must be an https link"), startSeconds: z.number().int().nonnegative().optional() }).strict().optional(),
  }).strict().optional(),
}).strict();

const block = z.object({
  key,
  name: text(120),
  kind: z.enum(["strength", "running", "skill", "flexibility", "check_in", "recovery", "class"]),
  category: z.enum(["main", "later", "optional"]),
  required: z.boolean(),
  estimatedMinutes: z.number().int().min(0).max(600),
  summary: text(300),
  setupNotes: z.string().max(1000).optional(),
  activities: z.array(activity).min(1).max(40),
}).strict();

const weekday = z.enum(WEEKDAYS);

const planSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,79}$/, "must be lowercase letters, digits, dots, dashes or underscores"),
  name: text(120),
  version: text(60),
  startsOn: isoDate,
  totalWeeks: z.number().int().min(1).max(104),
  timezone: z.string().max(64).optional(),
  calibrationWeeks: z.array(z.number().int().min(1).max(104)).max(104).default([]),
  schedule: z.partialRecord(weekday, z.array(block).max(12)),
  movement: z.partialRecord(weekday, z.array(key).max(12)).default({}),
  rotations: z.array(z.object({ day: weekday, variants: z.array(block).min(2).max(8) }).strict()).max(7).default([]),
  pinnedVariants: z.record(isoDate, key).default({}),
}).strict();

function activityProblems(path: string, candidate: PlanBlock): string[] {
  const problems: string[] = [];
  const keys = candidate.activities.map((item) => item.key);
  if (new Set(keys).size !== keys.length) problems.push(`${path}: activity keys must be unique within a workout.`);
  for (const item of candidate.activities) {
    if (item.type === "exercise" && !item.sets) problems.push(`${path}.${item.key}: an exercise needs a sets range.`);
  }
  if (candidate.kind === "flexibility") {
    const routine = candidate.activities[0];
    const holds = routine?.details?.holds;
    const valid = candidate.activities.length === 1 && routine.type === "flexibility" && Array.isArray(holds) && holds.length > 0
      && holds.every((hold) => hold && typeof hold === "object" && !Array.isArray(hold) && typeof (hold as { name?: unknown }).name === "string");
    if (!valid) problems.push(`${path}: a flexibility workout needs exactly one flexibility activity whose details.holds lists the holds.`);
  }
  return problems;
}

function crossChecks(plan: z.infer<typeof planSchema>): string[] {
  const problems: string[] = [];
  if (calendarDayName(plan.startsOn) !== "Sunday") problems.push("startsOn must be a Sunday; program weeks run Sunday to Saturday.");

  const definitions = new Map<string, PlanBlock>();
  const define = (path: string, candidate: PlanBlock) => {
    problems.push(...activityProblems(path, candidate));
    const existing = definitions.get(candidate.key);
    if (existing && !isDeepStrictEqual(existing, candidate)) problems.push(`${path}: workout "${candidate.key}" is defined differently elsewhere in the plan.`);
    definitions.set(candidate.key, existing ?? candidate);
  };

  const rotationByDay = new Map<Weekday, string[]>();
  for (const rotation of plan.rotations) {
    if (rotationByDay.has(rotation.day)) problems.push(`rotations: ${rotation.day} has more than one rotation.`);
    const keys = rotation.variants.map((variant) => variant.key);
    if (new Set(keys).size !== keys.length) problems.push(`rotations.${rotation.day}: variants must have different keys.`);
    rotationByDay.set(rotation.day, keys);
    rotation.variants.forEach((variant) => define(`rotations.${rotation.day}.${variant.key}`, variant as PlanBlock));
  }
  const allRotationKeys = new Map([...rotationByDay].flatMap(([day, keys]) => keys.map((item) => [item, day] as const)));

  for (const day of WEEKDAYS) {
    const blocks = plan.schedule[day] ?? [];
    const keys = blocks.map((item) => item.key);
    if (new Set(keys).size !== keys.length) problems.push(`schedule.${day}: a workout appears twice.`);
    blocks.forEach((item) => define(`schedule.${day}.${item.key}`, item as PlanBlock));

    const rotation = rotationByDay.get(day);
    for (const item of keys) {
      const owner = allRotationKeys.get(item);
      if (owner && owner !== day) problems.push(`schedule.${day}: "${item}" belongs to the ${owner} rotation and cannot also be scheduled on ${day}.`);
    }
    if (rotation) {
      const placeholders = keys.filter((item) => rotation.includes(item));
      if (placeholders.length !== 1 || placeholders[0] !== rotation[0]) {
        problems.push(`schedule.${day}: list the rotation's first variant ("${rotation[0]}") exactly once, and no other variant.`);
      }
    }

    const movable = plan.movement[day] ?? [];
    const allowed = new Set([...keys, ...(rotation ?? [])]);
    for (const item of movable) if (!allowed.has(item)) problems.push(`movement.${day}: "${item}" is not scheduled on ${day}.`);
    if (rotation && movable.length > 0 && !movable.some((item) => rotation.includes(item))) {
      problems.push(`movement.${day}: a rotation on a swappable day must move with it; add "${rotation[0]}".`);
    }
  }

  for (const [date, variant] of Object.entries(plan.pinnedVariants)) {
    const day = calendarDayName(date).toLowerCase() as Weekday;
    if (!rotationByDay.get(day)?.includes(variant)) problems.push(`pinnedVariants.${date}: "${variant}" is not a variant of a ${day} rotation.`);
  }
  for (const week of plan.calibrationWeeks) if (week > plan.totalWeeks) problems.push(`calibrationWeeks: week ${week} is beyond totalWeeks.`);
  if (plan.timezone !== undefined) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: plan.timezone }); } catch { problems.push(`timezone: "${plan.timezone}" is not a known time zone.`); }
  }
  return problems;
}

/** Exercises carry a baseline slot so logged performance can be shown against them. */
function withBaselines<T extends { activities: unknown[] }>(candidate: T): T {
  return { ...candidate, activities: (candidate.activities as PrescriptionActivity[]).map((item) => item.type === "exercise" && !item.baseline ? { ...item, baseline: noBaseline() } : item) };
}

/**
 * Returns the normalized plan or throws PlanValidationError listing every
 * problem. The result always carries `movement` and `rotations`, so none of
 * Block 1's legacy defaults apply to it.
 */
export function validatePlan(input: unknown): BlockOnePlan {
  let size: number;
  try { size = Buffer.byteLength(JSON.stringify(input) ?? ""); } catch { throw new PlanValidationError(["The plan is not valid JSON."]); }
  if (size > MAX_PLAN_BYTES) throw new PlanValidationError([`The plan is too large (${size} bytes; the limit is ${MAX_PLAN_BYTES}).`]);

  const parsed = planSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlanValidationError(parsed.error.issues.slice(0, 20).map((issue) => `${issue.path.join(".") || "plan"}: ${issue.message}.`));
  }
  const problems = crossChecks(parsed.data);
  if (problems.length) throw new PlanValidationError(problems);

  const plan = parsed.data;
  return {
    ...plan,
    timezone: plan.timezone ?? "America/Chicago",
    schedule: Object.fromEntries(WEEKDAYS.map((day) => [day, (plan.schedule[day] ?? []).map(withBaselines)])),
    movement: Object.fromEntries(WEEKDAYS.flatMap((day) => plan.movement[day]?.length ? [[day, plan.movement[day]!]] : [])),
    rotations: plan.rotations.map((rotation) => ({ day: rotation.day, variants: rotation.variants.map(withBaselines) })),
  } as BlockOnePlan;
}
