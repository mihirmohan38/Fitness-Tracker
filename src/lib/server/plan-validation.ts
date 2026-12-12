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
import { assertIsoDate, calendarDayName, planToday, sundayOnOrBefore } from "@/lib/week-schedule";

import { createSessionPrescription, parseSessionPrescription } from "./session-prescription";
import { editableTargetSchema, exerciseGuidanceSchema } from "./validation";

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const MAX_PLAN_BYTES = 200_000;
/** `details` itself is level 1; each object or array inside it adds one. */
export const MAX_DETAILS_DEPTH = 6;
/** Deeper than any valid plan (a rotation variant's details sit at level 8), so the schema never recurses far. */
const MAX_PLAN_DEPTH = 16;
/** The flexibility timer runs two rounds over exactly this many holds. */
export const FLEXIBILITY_HOLDS = 8;
export const MAX_ROUNDS = 30;
/** A queue plan lists 1 to this many workouts. */
export const MAX_QUEUE = 12;
/** A plan lists at most this many extras. */
export const MAX_EXTRAS = 12;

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

/** Containers from `value` down, counting `value` itself. Only called on input already capped at MAX_PLAN_DEPTH. */
function containerDepth(value: unknown): number {
  if (value === null || typeof value !== "object") return 0;
  return 1 + Math.max(0, ...Object.values(value).map(containerDepth));
}

/** Iterative, so a hostile body cannot overflow the stack before it is refused. */
function nestedDeeperThan(input: unknown, limit: number): boolean {
  const pending: Array<[unknown, number]> = [[input, 1]];
  while (pending.length) {
    const [value, depth] = pending.pop()!;
    if (value === null || typeof value !== "object") continue;
    if (depth > limit) return true;
    for (const child of Object.values(value)) pending.push([child, depth + 1]);
  }
  return false;
}

const details = z.record(z.string().max(60), jsonValue).superRefine((value, context) => {
  if (containerDepth(value) > MAX_DETAILS_DEPTH) context.addIssue({ code: "custom", message: `nested more than ${MAX_DETAILS_DEPTH} levels deep` });
  if ("rounds" in value && !(Number.isInteger(value.rounds) && Number(value.rounds) >= 1 && Number(value.rounds) <= MAX_ROUNDS)) {
    context.addIssue({ code: "custom", path: ["rounds"], message: `must be a whole number from 1 to ${MAX_ROUNDS}` });
  }
});

// Targets and guidance use the workout screen's own schemas, so a plan that saves can always be started.
const editable = editableTargetSchema.shape;
const guidance = exerciseGuidanceSchema.extend({ video: exerciseGuidanceSchema.shape.video.unwrap().strict().optional() }).strict();

const activity = z.object({
  key,
  name: text(120),
  type: z.enum(["warmup", "exercise", "intervals", "run", "sport", "skill", "class", "check_in", "flexibility", "recovery", "walk"]),
  optional: z.boolean().default(false),
  sets: editable.sets.unwrap().strict().optional(),
  reps: editable.reps.unwrap().strict().optional(),
  durationSeconds: z.union([z.number().finite().positive(), range]).optional(),
  rir: editable.rir.unwrap().strict().optional(),
  restSeconds: editable.restSeconds,
  loadReference: z.object({
    mode: z.enum(["bodyweight", "added_weight", "external_weight", "machine_assistance", "named_band_assistance", "no_load"]),
    value: z.number().finite().nonnegative().optional(),
    valueMax: z.number().finite().nonnegative().optional(),
    unit: z.enum(["lb", "kg"]).optional(),
    label: z.string().max(120).optional(),
  }).strict().optional(),
  details: details.optional(),
  guidance: guidance.optional(),
  // GET /api/program returns a baseline on each exercise; it is accepted and regenerated so a plan read back can be saved.
  baseline: z.unknown().optional(),
}).strict().transform(({ baseline: _ignored, ...rest }) => rest); // eslint-disable-line @typescript-eslint/no-unused-vars

const flexibilityHolds = z.array(z.object({ key, name: text(120), side: z.enum(["left", "right"]).nullable() }).strict()).length(FLEXIBILITY_HOLDS);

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
  startsOn: isoDate.optional(),
  totalWeeks: z.number().int().min(1).max(104),
  timezone: z.string().max(64).optional(),
  calibrationWeeks: z.array(z.number().int().min(1).max(104)).max(104).default([]),
  schedule: z.partialRecord(weekday, z.array(block).max(12)),
  movement: z.partialRecord(weekday, z.array(key).max(12)).default({}),
  rotations: z.array(z.object({ day: weekday, variants: z.array(block).min(2).max(8) }).strict()).max(7).default([]),
  pinnedVariants: z.record(isoDate, key).default({}),
  queue: z.array(block).min(1).max(MAX_QUEUE).optional(),
  extras: z.array(block).min(1).max(MAX_EXTRAS).optional(),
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
    const valid = candidate.activities.length === 1 && routine.type === "flexibility" && flexibilityHolds.safeParse(routine.details?.holds).success;
    if (!valid) problems.push(`${path}: a flexibility workout needs exactly one flexibility activity whose details.holds lists exactly ${FLEXIBILITY_HOLDS} holds, each { key, name, side } with side null, "left" or "right".`);
  }
  return problems;
}

/** A parsed plan once `startsOn` is known: given, or filled in by `withStart`. */
type ParsedPlan = z.infer<typeof planSchema> & { startsOn: string };

/** Keys that move in a week swap on `day`: the listed ones, plus the whole rotation when one variant is listed. */
function movableOn(plan: ParsedPlan, day: Weekday, rotationByDay: Map<Weekday, string[]>): Set<string> {
  const listed = plan.movement[day] ?? [];
  const rotation = rotationByDay.get(day) ?? [];
  return new Set(listed.some((item) => rotation.includes(item)) ? [...listed, ...rotation] : listed);
}

/** A workout that moves on one day but is fixed on another swappable day would be shown twice when a swap brings it there. */
function movementConsistencyProblems(plan: ParsedPlan, rotationByDay: Map<Weekday, string[]>): string[] {
  const problems: string[] = [];
  const presentOn = (day: Weekday) => new Set([...(plan.schedule[day] ?? []).map((item) => item.key), ...(rotationByDay.get(day) ?? [])]);
  for (const day of WEEKDAYS) {
    for (const item of movableOn(plan, day, rotationByDay)) {
      for (const other of WEEKDAYS) {
        const movableThere = movableOn(plan, other, rotationByDay);
        // Only a swappable day can receive a moved workout, so a fixed copy on a day that never swaps is harmless.
        if (other === day || movableThere.size === 0 || !presentOn(other).has(item) || movableThere.has(item)) continue;
        problems.push(`movement.${day}: "${item}" moves in a week swap on ${day} but is fixed on ${other}; list it in movement.${other} too, or use a different key on one of the days.`);
      }
    }
  }
  return problems;
}

function rotationProblems(plan: ParsedPlan): string[] {
  const problems: string[] = [];
  const owners = new Map<string, number>();
  for (const rotation of plan.rotations) {
    for (const item of new Set(rotation.variants.map((variant) => variant.key))) owners.set(item, (owners.get(item) ?? 0) + 1);
    if (new Set(rotation.variants.map((variant) => variant.kind)).size > 1) problems.push(`rotations.${rotation.day}: every variant must have the same kind.`);
  }
  for (const [item, count] of owners) if (count > 1) problems.push(`rotations: "${item}" is a variant of more than one rotation; a completion would advance each of them.`);
  return problems;
}

/**
 * A queue plan's workouts have no weekday, so the weekly rules that move or
 * alternate workouts between weekdays do not apply to it. Empty `movement`,
 * `rotations` and `pinnedVariants` are accepted: the app returns them.
 */
function queueProblems(plan: ParsedPlan): string[] {
  if (!plan.queue) return [];
  const problems: string[] = [];
  const keys = plan.queue.map((item) => item.key);
  if (new Set(keys).size !== keys.length) problems.push("queue: each workout must have a different key.");
  if (Object.values(plan.movement).some((listed) => listed?.length)) problems.push("movement: a queue plan has no fixed training days to swap; remove movement.");
  if (plan.rotations.length) problems.push("rotations: a queue plan cannot have rotations; list every workout that takes turns in queue instead.");
  if (Object.keys(plan.pinnedVariants).length) problems.push("pinnedVariants: a queue plan has no rotations to pin; remove pinnedVariants.");
  const queued = new Set(keys);
  for (const day of WEEKDAYS) {
    for (const item of plan.schedule[day] ?? []) {
      if (queued.has(item.key)) problems.push(`schedule.${day}: "${item.key}" is in the queue and cannot also be fixed to ${day}; a workout is either in the queue or on a weekday.`);
    }
  }
  return problems;
}

/** An extra is only ever added by hand, so it cannot also be planned on a day, in a rotation or in the queue. */
function extrasProblems(plan: ParsedPlan): string[] {
  if (!plan.extras) return [];
  const problems: string[] = [];
  const keys = plan.extras.map((item) => item.key);
  if (new Set(keys).size !== keys.length) problems.push("extras: each workout must have a different key.");
  const planned = new Set([
    ...WEEKDAYS.flatMap((day) => (plan.schedule[day] ?? []).map((item) => item.key)),
    ...plan.rotations.flatMap((rotation) => rotation.variants.map((item) => item.key)),
    ...(plan.queue ?? []).map((item) => item.key),
  ]);
  for (const item of new Set(keys)) {
    if (planned.has(item)) problems.push(`extras: "${item}" is already planned on a weekday, in a rotation or in the queue; an extra is only added by hand.`);
  }
  return problems;
}

function crossChecks(plan: ParsedPlan): string[] {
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

  problems.push(...movementConsistencyProblems(plan, rotationByDay), ...rotationProblems(plan));
  for (const item of plan.queue ?? []) define(`queue.${item.key}`, item as PlanBlock);
  problems.push(...queueProblems(plan));
  for (const item of plan.extras ?? []) define(`extras.${item.key}`, item as PlanBlock);
  problems.push(...extrasProblems(plan));

  for (const [date, variant] of Object.entries(plan.pinnedVariants)) {
    const day = calendarDayName(date).toLowerCase() as Weekday;
    if (date < plan.startsOn) problems.push(`pinnedVariants.${date}: the date is before startsOn (${plan.startsOn}).`);
    if (!rotationByDay.get(day)?.includes(variant)) problems.push(`pinnedVariants.${date}: "${variant}" is not a variant of a ${day} rotation.`);
  }
  for (const week of plan.calibrationWeeks) if (week > plan.totalWeeks) problems.push(`calibrationWeeks: week ${week} is beyond totalWeeks.`);
  if (plan.timezone !== undefined) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: plan.timezone }); } catch { problems.push(`timezone: "${plan.timezone}" is not a known time zone.`); }
  }
  return problems;
}

/** Exercises carry a fresh baseline slot so logged performance can be shown against them. */
function withBaselines<T extends { activities: unknown[] }>(candidate: T): T {
  return { ...candidate, activities: (candidate.activities as PrescriptionActivity[]).map((item) => item.type === "exercise" ? { ...item, baseline: noBaseline() } : item) };
}

/**
 * Final check: every workout, including each rotation variant, is started the
 * way the workout screen starts it and read back as it would be stored.
 * Returns one problem per workout that would fail.
 */
export function unstartableWorkouts(plan: BlockOnePlan): string[] {
  const workouts = [
    ...WEEKDAYS.flatMap((day) => (plan.schedule[day] ?? []).map((block) => [`schedule.${day}.${block.key}`, block] as const)),
    ...(plan.rotations ?? []).flatMap((rotation) => rotation.variants.map((block) => [`rotations.${rotation.day}.${block.key}`, block] as const)),
    ...(plan.queue ?? []).map((block) => [`queue.${block.key}`, block] as const),
    ...(plan.extras ?? []).map((block) => [`extras.${block.key}`, block] as const),
  ];
  const checked = new Set<string>();
  const problems: string[] = [];
  for (const [path, block] of workouts) {
    if (checked.has(block.key)) continue;
    checked.add(block.key);
    try {
      parseSessionPrescription(JSON.parse(JSON.stringify(createSessionPrescription(plan, block))));
    } catch (error) {
      problems.push(`${path}: workout "${block.name}" cannot be started: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return problems;
}

export interface ValidatePlanOptions {
  /** Today in the plan's zone; defaults to the clock (or TRAINING_LOG_TEST_TODAY). */
  today?: string;
  /** The instant `today` is taken from when `today` is not given. */
  now?: Date;
}

/**
 * A plan may leave out `startsOn`: it then starts on the day it is saved, and
 * week 1 is the Sunday-to-Saturday program week holding that day.
 */
function withStart(plan: z.infer<typeof planSchema>, options: ValidatePlanOptions): ParsedPlan {
  if (plan.startsOn) return { ...plan, startsOn: plan.startsOn };
  const today = options.today ?? planToday({ timezone: plan.timezone }, options.now);
  return { ...plan, startsOn: sundayOnOrBefore(today) };
}

/**
 * Returns the normalized plan or throws PlanValidationError listing every
 * problem. The result always carries `movement` and `rotations`, so none of
 * Block 1's legacy defaults apply to it. It carries `queue` and `extras` only
 * when the input has them, so a plan saved before they existed still compares
 * equal when it is saved again.
 */
export function validatePlan(input: unknown, options: ValidatePlanOptions = {}): BlockOnePlan {
  if (nestedDeeperThan(input, MAX_PLAN_DEPTH)) throw new PlanValidationError([`The plan is nested too deeply (more than ${MAX_PLAN_DEPTH} levels).`]);
  let size: number;
  try { size = Buffer.byteLength(JSON.stringify(input) ?? ""); } catch { throw new PlanValidationError(["The plan is not valid JSON."]); }
  if (size > MAX_PLAN_BYTES) throw new PlanValidationError([`The plan is too large (${size} bytes; the limit is ${MAX_PLAN_BYTES}).`]);

  const parsed = planSchema.safeParse(input);
  if (!parsed.success) {
    throw new PlanValidationError(parsed.error.issues.slice(0, 20).map((issue) => `${issue.path.join(".") || "plan"}: ${issue.message.replace(/\.$/, "")}.`));
  }
  const plan = withStart(parsed.data, options);
  const problems = crossChecks(plan);
  if (problems.length) throw new PlanValidationError(problems);

  const { queue: _queue, extras: _extras, ...rest } = plan; // eslint-disable-line @typescript-eslint/no-unused-vars
  const normalized = {
    ...rest,
    timezone: plan.timezone ?? "America/Chicago",
    schedule: Object.fromEntries(WEEKDAYS.map((day) => [day, (plan.schedule[day] ?? []).map(withBaselines)])),
    movement: Object.fromEntries(WEEKDAYS.flatMap((day) => plan.movement[day]?.length ? [[day, plan.movement[day]!]] : [])),
    rotations: plan.rotations.map((rotation) => ({ day: rotation.day, variants: rotation.variants.map(withBaselines) })),
    ...(plan.queue ? { queue: plan.queue.map(withBaselines) } : {}),
    ...(plan.extras ? { extras: plan.extras.map(withBaselines) } : {}),
  } as BlockOnePlan;
  const unstartable = unstartableWorkouts(normalized);
  if (unstartable.length) throw new PlanValidationError(unstartable);
  return normalized;
}
