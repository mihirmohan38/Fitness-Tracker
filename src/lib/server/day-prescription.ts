import type { BlockOnePlan, PlanBlock } from "@/data/block-1";
import { isDeepStrictEqual } from "node:util";
import type {
  DayWorkoutMutationInput,
  DayWorkoutOperation,
  DayWorkoutPrescription,
  DayWorkoutSlot,
  PlanBlockSnapshot,
  WorkoutLibraryEntry,
} from "@/lib/contracts";
import { TRAINING_WORKOUT_KINDS } from "@/lib/workout-kinds";

const ELIGIBLE_KINDS = TRAINING_WORKOUT_KINDS;
const KIND_RANK = new Map([["strength", 0], ["running", 1], ["skill", 2]]);
const MAX_SLOTS = 60;
const MAX_CHANGES = 500;

export class DayWorkoutValidationError extends Error {
  readonly code = "INVALID_DAY_WORKOUT";

  constructor(message: string) {
    super(message);
    this.name = "DayWorkoutValidationError";
  }
}

type ResolvedBlockInput = PlanBlockSnapshot | PlanBlock | { block: PlanBlockSnapshot | PlanBlock };

function cloneBlock(block: PlanBlockSnapshot | PlanBlock): PlanBlockSnapshot {
  return structuredClone(block) as PlanBlockSnapshot;
}

function unwrappedBlock(value: ResolvedBlockInput): PlanBlockSnapshot {
  return cloneBlock("block" in value ? value.block : value);
}

function fail(message: string): never {
  throw new DayWorkoutValidationError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function validateBlock(value: unknown): asserts value is PlanBlockSnapshot {
  if (!isRecord(value)) fail("Stored day workout prescription is invalid.");
  for (const key of ["key", "name", "kind", "category", "summary"] as const) {
    if (typeof value[key] !== "string" || !value[key]) fail("Stored day workout prescription is invalid.");
  }
  if (!(["main", "later", "optional"] as unknown[]).includes(value.category)) fail("Stored day workout prescription is invalid.");
  if (typeof value.required !== "boolean" || typeof value.estimatedMinutes !== "number" || value.estimatedMinutes < 0) fail("Stored day workout prescription is invalid.");
  if (!Array.isArray(value.activities)) fail("Stored day workout prescription is invalid.");
  for (const activity of value.activities) {
    if (!isRecord(activity) || typeof activity.key !== "string" || !activity.key || typeof activity.name !== "string" || typeof activity.type !== "string" || typeof activity.optional !== "boolean") {
      fail("Stored day workout prescription is invalid.");
    }
  }
}

export function validateDayWorkoutPrescription(value: unknown): asserts value is DayWorkoutPrescription {
  if (!isRecord(value) || value.schemaVersion !== 1 || typeof value.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) fail("Stored day workout prescription is invalid.");
  if (!isRecord(value.sourceProgram) || typeof value.sourceProgram.id !== "string" || !value.sourceProgram.id || typeof value.sourceProgram.version !== "string") fail("Stored day workout prescription is invalid.");
  if (!Array.isArray(value.slots) || value.slots.length > MAX_SLOTS || !Array.isArray(value.changes) || value.changes.length > MAX_CHANGES) fail("Stored day workout prescription is invalid.");
  const slotIds = new Set<string>();
  const blockKeys = new Set<string>();
  for (const slot of value.slots) {
    if (!isRecord(slot) || typeof slot.slotId !== "string" || !slot.slotId || slotIds.has(slot.slotId) || typeof slot.countsTowardRequired !== "boolean" || !isRecord(slot.provenance)) fail("Stored day workout prescription is invalid.");
    slotIds.add(slot.slotId);
    validateBlock(slot.effective);
    if (blockKeys.has(slot.effective.key)) fail("Stored day workout prescription contains duplicate active workouts.");
    blockKeys.add(slot.effective.key);
    if (slot.original !== null) validateBlock(slot.original);
    const kind = slot.provenance.kind;
    if (kind === "prescribed") {
      if (slot.original === null) fail("Stored day workout prescription is invalid.");
    } else if (kind === "added") {
      if (slot.original !== null || typeof slot.provenance.changedAt !== "string") fail("Stored day workout prescription is invalid.");
    } else if (kind === "replacement") {
      if (slot.original === null || typeof slot.provenance.replacedBlockKey !== "string" || typeof slot.provenance.replacedBlockName !== "string" || typeof slot.provenance.changedAt !== "string") fail("Stored day workout prescription is invalid.");
    } else fail("Stored day workout prescription is invalid.");
  }
  for (const change of value.changes) {
    if (!isRecord(change) || !["replace", "add", "remove_added", "restore"].includes(String(change.type)) || typeof change.slotId !== "string" || typeof change.changedAt !== "string") fail("Stored day workout prescription is invalid.");
    if (change.previousBlock !== undefined) validateBlock(change.previousBlock);
  }
}

export function parseDayWorkoutPrescription(value: unknown): DayWorkoutPrescription | null {
  if (value == null || value === "") return null;
  let parsed = value;
  if (typeof value === "string") {
    try { parsed = JSON.parse(value); } catch { fail("Stored day workout prescription is invalid."); }
  }
  validateDayWorkoutPrescription(parsed);
  return structuredClone(parsed);
}

/** Keys of the workouts a stored one-day edit puts on its date; empty when the date has no edit. */
export function dayEditKeys(stored: unknown): string[] {
  return parseDayWorkoutPrescription(stored)?.slots.map((slot) => slot.effective.key) ?? [];
}

/**
 * The workouts Add workout and Change workout offer: the plan's training
 * workouts, plus its extras whatever their kind, since an extra exists only
 * to be added by hand.
 */
export function programWorkoutLibrary(plan: BlockOnePlan): WorkoutLibraryEntry[] {
  const byKey = new Map<string, WorkoutLibraryEntry>();
  const planned = [...Object.values(plan.schedule).flat(), ...(plan.rotations ? plan.rotations.flatMap((rotation) => rotation.variants) : plan.lowerVariants ?? []), ...(plan.queue ?? [])];
  for (const block of [...planned.filter((item) => ELIGIBLE_KINDS.has(item.kind)), ...(plan.extras ?? [])]) {
    const snapshot = cloneBlock(block);
    const existing = byKey.get(snapshot.key);
    if (existing && !isDeepStrictEqual(existing, snapshot)) fail(`Program workout ${snapshot.key} has conflicting definitions.`);
    byKey.set(snapshot.key, existing ?? snapshot);
  }
  return [...byKey.values()].sort((left, right) =>
    (KIND_RANK.get(left.kind) ?? 99) - (KIND_RANK.get(right.kind) ?? 99)
      || left.name.localeCompare(right.name)
      || left.key.localeCompare(right.key));
}

export function createDayWorkoutPrescription(plan: BlockOnePlan, date: string, resolvedBlocks: ResolvedBlockInput[]): DayWorkoutPrescription {
  const slots = resolvedBlocks.map((item) => {
    const block = unwrappedBlock(item);
    return {
      slotId: block.key,
      original: cloneBlock(block),
      effective: cloneBlock(block),
      countsTowardRequired: block.required,
      provenance: { kind: "prescribed" as const },
    };
  });
  const result: DayWorkoutPrescription = {
    schemaVersion: 1,
    sourceProgram: { id: plan.id, version: plan.version },
    date,
    slots,
    changes: [],
  };
  validateDayWorkoutPrescription(result);
  return result;
}

export function resolvedDaySlots(plan: BlockOnePlan, date: string, resolvedBlocks: ResolvedBlockInput[], stored?: DayWorkoutPrescription | null): DayWorkoutSlot[] {
  const parsed = stored ? parseDayWorkoutPrescription(stored) : null;
  if (parsed) {
    if (parsed.date !== date) fail("Stored day workout prescription is for a different date.");
    return structuredClone(parsed.slots);
  }
  return createDayWorkoutPrescription(plan, date, resolvedBlocks).slots;
}

interface ApplyOptions {
  changedAt: string;
  addedSlotId?: string;
  isPristine: (slot: DayWorkoutSlot) => boolean;
}

export function applyDayWorkoutOperation(
  current: DayWorkoutPrescription,
  operation: DayWorkoutOperation | DayWorkoutMutationInput["operation"],
  library: WorkoutLibraryEntry[],
  options: ApplyOptions,
): DayWorkoutPrescription {
  const next = parseDayWorkoutPrescription(current)!;
  const targetIndex = "slotId" in operation ? next.slots.findIndex((slot) => slot.slotId === operation.slotId) : -1;
  const target = targetIndex >= 0 ? next.slots[targetIndex] : null;
  const chosen = "workoutKey" in operation ? library.find((item) => item.key === operation.workoutKey) : undefined;
  if ("workoutKey" in operation && !chosen) fail("Choose a workout from this program.");

  if (operation.type === "replace") {
    if (!target) fail("Workout slot was not found.");
    if (target.provenance.kind === "added" || target.effective.category !== "main") fail("Only the planned main workout can be changed.");
    if (!target.original || !ELIGIBLE_KINDS.has(target.original.kind)) fail("Only a scheduled training workout can be changed.");
    if (!ELIGIBLE_KINDS.has(chosen!.kind)) fail("Only a training workout can take the place of a planned one; add this one instead.");
    if (!options.isPristine(target)) fail("This workout has started and can no longer be changed.");
    if (next.slots.some((slot) => slot.effective.key === chosen!.key)) fail("That workout is already active on this date.");
    const original = target.original;
    const replacement = cloneBlock(chosen!);
    replacement.category = target.effective.category;
    replacement.required = target.effective.required;
    next.slots[targetIndex] = {
      ...target,
      effective: replacement,
      provenance: { kind: "replacement", replacedBlockKey: original.key, replacedBlockName: original.name, changedAt: options.changedAt },
    };
    next.changes.push({ type: "replace", slotId: target.slotId, changedAt: options.changedAt, previousBlock: cloneBlock(target.effective) });
  } else if (operation.type === "add") {
    if (next.slots.length >= MAX_SLOTS) fail("This date already has the maximum number of workouts.");
    if (next.slots.some((slot) => slot.effective.key === chosen!.key)) fail("That workout is already active on this date.");
    const slotId = options.addedSlotId;
    if (!slotId?.startsWith("added:") || next.slots.some((slot) => slot.slotId === slotId)) fail("Added workout slot is invalid.");
    const effective = cloneBlock(chosen!);
    effective.category = "optional";
    effective.required = false;
    next.slots.push({ slotId, original: null, effective, countsTowardRequired: false, provenance: { kind: "added", changedAt: options.changedAt } });
    next.changes.push({ type: "add", slotId, changedAt: options.changedAt });
  } else if (operation.type === "remove_added") {
    if (!target || target.provenance.kind !== "added") fail("Only an added workout can be removed.");
    if (!options.isPristine(target)) fail("This workout has started and can no longer be changed.");
    next.slots.splice(targetIndex, 1);
    next.changes.push({ type: "remove_added", slotId: target.slotId, changedAt: options.changedAt, previousBlock: cloneBlock(target.effective) });
  } else {
    if (!target || target.provenance.kind !== "replacement" || !target.original) fail("Only a changed workout can be restored.");
    if (!options.isPristine(target)) fail("This workout has started and can no longer be changed.");
    if (next.slots.some((slot, index) => index !== targetIndex && slot.effective.key === target.original!.key)) fail("The planned workout is already active on this date.");
    next.slots[targetIndex] = { ...target, effective: cloneBlock(target.original), provenance: { kind: "prescribed" } };
    next.changes.push({ type: "restore", slotId: target.slotId, changedAt: options.changedAt, previousBlock: cloneBlock(target.effective) });
  }

  if (next.changes.length > MAX_CHANGES) fail("This date has too many workout changes.");
  validateDayWorkoutPrescription(next);
  return next;
}
