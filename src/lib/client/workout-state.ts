import type { ActivityEntry, ExerciseMemory, JsonValue, LoadMode, PrescriptionActivity, SessionActivitySlot, SetEntry, TrainingBlock } from "@/lib/contracts";
import { dateLabel } from "@/lib/client/format";

export type SetDraft = {
  id?: number; loadMode: LoadMode; load: string; unit: "lb" | "kg"; band: string;
  reps: string; left: string; right: string; rir: string; seconds: string;
  leftSeconds: string; rightSeconds: string; note: string; variation: string;
  quality: string; contactHeight: string; distance: string; done: boolean; touched: boolean;
  source: string; repSource: string;
  loadAnchor?: { load: string; unit: "lb" | "kg" };
};
export type WorkoutRest = { setId: number; exerciseKey: string; setNumber: number; startedAt: number; targetSeconds: number; pausedAt: number | null; pausedMs: number; endedAt: number | null };
const str = (value: JsonValue | undefined) => value === null || value === undefined ? "" : String(value);
export const numberOrNull = (value: string) => value.trim() === "" ? null : Number(value);
export function convertLoad(load: string, from: "lb" | "kg", to: "lb" | "kg"): string {
  if (load.trim() === "" || from === to) return load;
  const converted = from === "lb" ? Number(load) / 2.2046226218 : Number(load) * 2.2046226218;
  return Number.isFinite(converted) ? String(Math.round(converted * 10) / 10) : load;
}
export function editDraft(draft: SetDraft, change: Partial<SetDraft>): SetDraft {
  const updated = { ...draft, ...change, touched: true };
  if (change.load !== undefined) updated.loadAnchor = undefined;
  else if (change.unit && change.unit !== draft.unit) {
    const anchor = draft.loadAnchor ?? { load: draft.load, unit: draft.unit };
    updated.load = convertLoad(anchor.load, anchor.unit, change.unit);
    updated.loadAnchor = anchor;
  }
  return updated;
}
export const loadModes: { value: LoadMode; label: string }[] = [
  { value: "external_weight", label: "External weight" }, { value: "bodyweight", label: "Bodyweight" },
  { value: "added_weight", label: "Added weight" }, { value: "machine_assistance", label: "Machine assistance" },
  { value: "named_band_assistance", label: "Named band assistance" }, { value: "no_load", label: "No load" },
];
export function additionalSetTarget(activity: PrescriptionActivity) {
  return { min: (activity.sets?.min ?? 1) + 1, max: (activity.sets?.max ?? 1) + 1 };
}
export function slotHasEvidence(block: TrainingBlock, slot: SessionActivitySlot): boolean {
  const keys = new Set([
    slot.effective.key,
    slot.original?.key,
    ...(block.sessionPrescription?.changes.filter((change) => change.slotId === slot.slotId).map((change) => change.previousActivity?.key) ?? []),
  ].filter((key): key is string => Boolean(key)));
  return block.actual.sets.some((set) => keys.has(set.exerciseKey)) || block.actual.activities.some((activity) => keys.has(activity.activityKey));
}
export function draftFor(activity: PrescriptionActivity, set?: SetEntry): SetDraft {
  const baseline = activity.baseline;
  const suggested = baseline?.suggested;
  const mode = set?.loadMode ?? suggested?.loadMode ?? activity.loadReference?.mode ?? (/band/.test(activity.key) || activity.details?.bandLabelSupported ? "named_band_assistance" : /pogo|jump|bound/.test(activity.key) ? "no_load" : /pistol|ring_support|chin_up|pull_up/.test(activity.key) ? "bodyweight" : "external_weight");
  const perSide = !!(activity.reps?.perSide || activity.details?.perSide);
  const historical = baseline?.basis === "logged_actual";
  const source = set ? "Recorded actual" : historical ? `Suggested from ${baseline?.provenance?.sourceDate ? dateLabel(baseline.provenance.sourceDate, "short") : "previous training"}` : baseline?.status === "available" ? "Plan start" : "No baseline yet";
  return {
    id: set?.id, loadMode: mode,
    load: str(set ? set.loadValue : suggested?.loadValue ?? suggested?.loadValueRange?.min ?? activity.loadReference?.value ?? null),
    unit: set?.loadUnit ?? suggested?.loadUnit ?? activity.loadReference?.unit ?? "lb",
    band: set?.bandLabel ?? suggested?.bandLabel ?? "",
    reps: str(set ? set.reps : suggested?.reps ?? (perSide ? null : activity.reps?.min)),
    left: str(set ? set.leftReps : suggested?.leftReps ?? (perSide ? activity.reps?.min : null)),
    right: str(set ? set.rightReps : suggested?.rightReps ?? (perSide ? activity.reps?.min : null)),
    rir: str(set?.rir), seconds: str(set?.details.durationSeconds), leftSeconds: str(set?.details.leftDurationSeconds), rightSeconds: str(set?.details.rightDurationSeconds),
    note: str(set?.details.note), variation: str(set?.details.variation), quality: str(set?.details.quality), contactHeight: str(set?.details.contactHeight), distance: str(set?.details.distance),
    done: !!set?.completedAt, touched: false, source,
    repSource: set ? "Recorded reps" : historical && (suggested?.reps !== null || suggested?.leftReps !== null) ? "Previous reps" : "Planned reps",
  };
}
export function carryDraft(previous: SetDraft, number: number): SetDraft {
  return { ...previous, id: undefined, rir: "", done: false, touched: false, note: "", variation: "", seconds: "", leftSeconds: "", rightSeconds: "", quality: "", contactHeight: "", distance: "", source: `Carried from set ${number}`, repSource: "Previous set reps", loadAnchor: undefined };
}
export function preloadDraft(activity: PrescriptionActivity, setNumber: number, memory?: ExerciseMemory, existing?: SetDraft, previous?: SetDraft): SetDraft {
  if (existing?.done || existing?.touched) return existing;
  if (previous?.done) return carryDraft(previous, setNumber - 1);
  // A legacy single-set baseline is evidence, not a position-specific preload.
  const base = draftFor(activity.baseline?.basis === "logged_actual" ? { ...activity, baseline: undefined } : activity);
  const historical = memory?.lastExposure?.sets.find((set) => set.setNumber === setNumber && set.loadMode === base.loadMode);
  if (historical) return { ...base, loadMode: historical.loadMode, load: str(historical.loadValue), unit: historical.loadUnit ?? base.unit, band: historical.bandLabel ?? "", reps: str(historical.reps), left: str(historical.leftReps), right: str(historical.rightReps), source: `Last workout · set ${setNumber}`, repSource: "Previous reps" };
  return base;
}
export function mergeSet(block: TrainingBlock, set: SetEntry): TrainingBlock {
  const sets = block.actual.sets.filter((row) => row.id !== set.id && !(row.blockId === set.blockId && row.exerciseKey === set.exerciseKey && row.setNumber === set.setNumber));
  return { ...block, actual: { ...block.actual, sets: [...sets, set].sort((a, b) => a.id - b.id) } };
}
export function mergeActivity(block: TrainingBlock, activity: ActivityEntry): TrainingBlock {
  return { ...block, actual: { ...block.actual, activities: [...block.actual.activities.filter((row) => row.id !== activity.id && row.activityKey !== activity.activityKey), activity] } };
}
export function initialDrafts(block: TrainingBlock, existing: Record<string, SetDraft[]> = {}): Record<string, SetDraft[]> {
  return Object.fromEntries(block.prescription.activities.filter((a) => a.sets).map((activity) => {
    const actuals = block.actual.sets.filter((set) => set.exerciseKey === activity.key);
    const count = Math.max(activity.sets!.min, ...actuals.map((set) => set.setNumber));
    const rows: SetDraft[] = [];
    for (let i = 0; i < count; i++) {
      const actual = actuals.find((set) => set.setNumber === i + 1);
      rows.push(actual ? draftFor(activity, actual) : preloadDraft(activity, i + 1, block.exerciseMemory?.[activity.key], existing[activity.key]?.[i], rows[i - 1]));
    }
    return [activity.key, rows];
  }));
}
export function restElapsed(rest: WorkoutRest, now: number) { return Math.max(0, ((rest.pausedAt ?? now) - rest.startedAt - rest.pausedMs) / 1000); }
export function restoredRest(block: TrainingBlock): WorkoutRest | null {
  for (const set of [...block.actual.sets].reverse()) {
    const timer = set.details.restTimer as unknown as WorkoutRest | undefined;
    if (timer && typeof timer.startedAt === "number" && timer.endedAt === null && set.restSeconds === null) return { ...timer, setId: set.id, exerciseKey: set.exerciseKey, setNumber: set.setNumber };
  }
  return null;
}
