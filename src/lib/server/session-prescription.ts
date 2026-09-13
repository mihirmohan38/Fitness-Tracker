import { randomUUID } from "node:crypto";
import type { BlockOnePlan, PlanBlock } from "@/data/block-1";
import type { ActivityEntry, PrescriptionActivity, SessionPrescriptionInput, SessionPrescriptionSnapshot, SetEntry } from "@/lib/contracts";
import { editableTargetSchema, exerciseGuidanceSchema, sessionPrescriptionSchema } from "./validation";
import { dayBlocks } from "@/lib/week-schedule";

export class WorkoutConflictError extends Error {
  constructor(message = "Workout changed in another tab. Review the updated order.", public code = "STALE_WORKOUT", public slotId?: string) { super(message); }
}
export class PrescriptionValidationError extends Error {}

export function requiredSessionChangesComplete(snapshot: SessionPrescriptionSnapshot, sets: SetEntry[]): boolean {
  return snapshot.slots.every((slot) => !slot.countsTowardCompletion || (slot.disposition !== "skipped" && (slot.provenance.kind !== "replacement"
    || sets.filter((set) => set.exerciseKey === slot.effective.key && set.completedAt).length >= (slot.effective.sets?.min ?? 1))));
}

export function programExerciseLibrary(plan: BlockOnePlan): PrescriptionActivity[] {
  const variants = (plan as BlockOnePlan & { lowerVariants?: PlanBlock[] }).lowerVariants ?? dayBlocks("Sunday", "lower_b", plan);
  return [...new Map([...Object.values(plan.schedule).flat(), ...variants].flatMap((block) => block.activities).filter((activity) => activity.type === "exercise").map((activity) => [activity.key, activity])).values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function createSessionPrescription(plan: BlockOnePlan, planned: PlanBlock): SessionPrescriptionSnapshot {
  const { activities, ...block } = structuredClone(planned);
  const snapshot: SessionPrescriptionSnapshot = {
    schemaVersion: 1, sourceProgram: { id: plan.id, version: plan.version }, block,
    slots: activities.map((activity) => ({ slotId: activity.key, original: structuredClone(activity), effective: activity, disposition: "active", countsTowardCompletion: !activity.optional, provenance: { kind: "prescribed" } })),
    changes: [],
  };
  return parseSessionPrescription(snapshot)!;
}

/** Invalid stored snapshots fail closed; never silently reconstruct and overwrite them. */
export function parseSessionPrescription(raw: unknown): SessionPrescriptionSnapshot | null {
  if (raw == null) return null;
  let value: SessionPrescriptionSnapshot;
  try { value = (typeof raw === "string" ? JSON.parse(raw) : structuredClone(raw)) as SessionPrescriptionSnapshot; }
  catch { throw new Error("Stored session prescription is invalid."); }
  const validActivity = (activity: PrescriptionActivity) => {
    if (!activity || typeof activity.key !== "string" || !activity.key || activity.key.length > 120 || typeof activity.name !== "string" || !activity.name.trim() || activity.name.length > 300 || !["warmup", "exercise", "intervals", "run", "sport", "skill", "class", "check_in", "flexibility", "recovery", "walk"].includes(activity.type) || typeof activity.optional !== "boolean") throw new Error("Stored session prescription is invalid.");
    if (!editableTargetSchema.safeParse({ sets: activity.sets, reps: activity.reps, rir: activity.rir, restSeconds: activity.restSeconds }).success) throw new Error("Stored session prescription targets are invalid.");
    if (activity.guidance && !exerciseGuidanceSchema.safeParse(activity.guidance).success) throw new Error("Stored session prescription guidance is invalid.");
  };
  if (value?.schemaVersion !== 1 || !value.sourceProgram?.id || !value.sourceProgram.version || !value.block?.key || !Array.isArray(value.slots) || !Array.isArray(value.changes)) throw new Error("Stored session prescription is invalid.");
  if (typeof value.block.name !== "string" || typeof value.block.kind !== "string" || typeof value.block.required !== "boolean" || !["main", "later", "optional"].includes(value.block.category) || !Number.isFinite(value.block.estimatedMinutes) || typeof value.block.summary !== "string") throw new Error("Stored session prescription is invalid.");
  for (const slot of value.slots) {
    if (!slot.slotId || !["active", "skipped"].includes(slot.disposition) || typeof slot.countsTowardCompletion !== "boolean" || !["prescribed", "added", "replacement"].includes(slot.provenance?.kind)) throw new Error("Stored session prescription is invalid.");
    validActivity(slot.effective);
    if (slot.original) validActivity(slot.original);
    if (!slot.original && slot.countsTowardCompletion) throw new Error("Stored added exercise cannot count toward prescribed completion.");
    if (slot.provenance.kind === "replacement" && (typeof slot.provenance.replacedActivityKey !== "string" || typeof slot.provenance.replacedActivityName !== "string" || !Number.isInteger(slot.provenance.replacedAfterCompletedSets) || slot.provenance.replacedAfterCompletedSets < 0 || typeof slot.provenance.changedAt !== "string")) throw new Error("Stored replacement provenance is invalid.");
  }
  for (const change of value.changes) {
    if (!["replace", "add", "update", "reorder", "skip", "remove_added"].includes(change.type) || typeof change.changedAt !== "string" || (change.slotId !== null && typeof change.slotId !== "string")) throw new Error("Stored session changes are invalid.");
    if (change.previousActivity) validActivity(change.previousActivity);
  }
  if (new Set(value.slots.map((slot) => slot.slotId)).size !== value.slots.length || new Set(value.slots.map((slot) => slot.effective.key)).size !== value.slots.length) throw new Error("Stored session prescription is invalid.");
  return value;
}

export function applySessionOperation(snapshot: SessionPrescriptionSnapshot, input: SessionPrescriptionInput, library: PrescriptionActivity[], actual: { sets: SetEntry[]; activities: ActivityEntry[] }, now = new Date().toISOString()): SessionPrescriptionSnapshot {
  const { operation: op } = sessionPrescriptionSchema.parse(input);
  if (snapshot.block.kind !== "strength") throw new PrescriptionValidationError("Session exercise changes are available only for strength workouts.");
  const next = structuredClone(snapshot);
  const index = "slotId" in op ? next.slots.findIndex((slot) => slot.slotId === op.slotId) : -1;
  const slot = next.slots[index];
  const evidence = (key: string) => actual.sets.some((set) => set.exerciseKey === key) || actual.activities.some((activity) => activity.activityKey === key);
  const slotEvidence = (slotId: string, effectiveKey: string) => {
    const original = next.slots.find((item) => item.slotId === slotId)?.original;
    return evidence(effectiveKey) || Boolean(original && evidence(original.key))
      || next.changes.some((change) => change.slotId === slotId && change.previousActivity && evidence(change.previousActivity.key));
  };
  const count = (key: string) => actual.sets.filter((set) => set.exerciseKey === key && set.completedAt).length;
  const complete = (key: string, minimum: number | undefined) => minimum != null ? count(key) >= minimum : actual.activities.some((activity) => activity.activityKey === key && activity.status === "complete");
  if ("slotId" in op && !slot) throw new PrescriptionValidationError("Exercise slot is not present in this workout.");
  if (slot?.effective.type === "warmup") throw new PrescriptionValidationError("Warm-up must remain first and cannot be changed.");
  if (slot && slot.effective.type !== "exercise") throw new PrescriptionValidationError("Only exercise prescriptions can be changed.");
  if (slot && ["replace", "skip", "remove_added"].includes(op.type) && complete(slot.effective.key, slot.effective.sets?.min)) throw new PrescriptionValidationError("Completed exercises cannot be changed.");
  const knownExercise = (key: string) => {
    const exercise = library.find((activity) => activity.key === key);
    if (!exercise || exercise.type !== "exercise") throw new PrescriptionValidationError("Exercise must belong to the program library.");
    const duplicate = next.slots.find((item) => item.effective.key === key);
    if (duplicate) throw new WorkoutConflictError("This exercise is already in the workout.", "DUPLICATE_EXERCISE", duplicate.slotId);
    if (evidence(key)) throw new PrescriptionValidationError("An exercise with recorded evidence cannot be added again.");
    return structuredClone(exercise);
  };
  const priorActivity = slot ? structuredClone(slot.effective) : undefined;
  let changedSlotId: string | null = slot?.slotId ?? null;
  if (op.type === "add") {
    if (next.slots.length >= 60) throw new PrescriptionValidationError("This workout cannot exceed 60 activities.");
    const effective = { ...knownExercise(op.exerciseKey), ...editableTargetSchema.parse(op.prescription) };
    const after = op.afterSlotId ? next.slots.findIndex((item) => item.slotId === op.afterSlotId) : next.slots.length - 1;
    if (op.afterSlotId && after < 0) throw new PrescriptionValidationError("Insertion slot is not present in this workout.");
    changedSlotId = `added:${randomUUID()}`;
    next.slots.splice(after + 1, 0, { slotId: changedSlotId, original: null, effective, disposition: "active", countsTowardCompletion: false, provenance: { kind: "added", addedAt: now } });
  } else if (op.type === "replace") {
    if (count(slot.effective.key) && !op.prescription.sets) throw new PrescriptionValidationError("Replacing remaining work requires an explicit remaining set count.");
    const exercise = knownExercise(op.exerciseKey);
    slot.effective = { ...exercise, sets: slot.effective.sets, reps: slot.effective.reps, rir: slot.effective.rir, restSeconds: slot.effective.restSeconds, ...op.prescription };
    slot.disposition = "active";
    slot.provenance = { kind: "replacement", replacedActivityKey: priorActivity!.key, replacedActivityName: priorActivity!.name, replacedAfterCompletedSets: count(priorActivity!.key), reason: op.reason || null, changedAt: now };
  } else if (op.type === "update") {
    if (evidence(slot.effective.key)) {
      const extendsSetsOnly = Object.keys(op.prescription).length === 1 && op.prescription.sets && slot.effective.sets
        && op.prescription.sets.min >= slot.effective.sets.min && op.prescription.sets.max > slot.effective.sets.max && op.prescription.sets.min >= count(slot.effective.key);
      if (!extendsSetsOnly) throw new PrescriptionValidationError("Recorded exercises can only add sets. Replace remaining work to change targets.");
    }
    slot.effective = { ...slot.effective, ...op.prescription };
  } else if (op.type === "skip") {
    if (evidence(slot.effective.key)) throw new PrescriptionValidationError("Recorded exercises cannot be skipped. Finish this workout as partial.");
    slot.disposition = "skipped";
  } else if (op.type === "remove_added") {
    if (slot.original || slotEvidence(slot.slotId, slot.effective.key)) throw new PrescriptionValidationError("Only an unstarted added exercise can be removed.");
    next.slots.splice(index, 1);
  } else if (op.type === "reorder") {
    if (op.orderedSlotIds.length !== next.slots.length || new Set(op.orderedSlotIds).size !== next.slots.length || op.orderedSlotIds.some((id) => !next.slots.some((item) => item.slotId === id))) throw new PrescriptionValidationError("Order must contain every current slot exactly once.");
    for (const [position, item] of next.slots.entries()) {
      if ((item.effective.type === "warmup" || slotEvidence(item.slotId, item.effective.key)) && op.orderedSlotIds[position] !== item.slotId) throw new PrescriptionValidationError("Warm-up and recorded exercises cannot move.");
    }
    next.slots = op.orderedSlotIds.map((id) => next.slots.find((item) => item.slotId === id)!);
  }
  next.changes.push({ type: op.type, slotId: changedSlotId, changedAt: now, reason: "reason" in op ? op.reason || null : null, ...(priorActivity ? { previousActivity: priorActivity } : {}) });
  return parseSessionPrescription(next)!;
}

export function snapshotActivity(snapshot: SessionPrescriptionSnapshot, key: string, correction = false): PrescriptionActivity | undefined {
  return snapshot.slots.find((slot) => slot.effective.key === key && (correction || slot.disposition === "active"))?.effective
    ?? (correction ? snapshot.changes.findLast((change) => change.previousActivity?.key === key)?.previousActivity : undefined);
}
