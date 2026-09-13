import type { ExerciseBaseline, ExerciseMemory, ExerciseMemorySet, PrescriptionActivity, SetEntry } from "@/lib/contracts";

export interface MemoryEvidence { date: string; set: SetEntry }
export function baselineFromEvidence({ date, set }: MemoryEvidence): ExerciseBaseline {
  const values = { loadMode: set.loadMode, loadValue: set.loadValue, loadUnit: set.loadUnit, bandLabel: set.bandLabel, reps: set.reps, leftReps: set.leftReps, rightReps: set.rightReps, rir: set.rir };
  const load = set.loadMode === "named_band_assistance" ? set.bandLabel : set.loadValue != null ? `${set.loadMode === "added_weight" ? "+" : ""}${set.loadValue} ${set.loadUnit ?? ""}`.trim() : set.loadMode === "bodyweight" ? "bodyweight" : "no load";
  const reps = set.leftReps != null || set.rightReps != null ? `L ${set.leftReps ?? "—"} / R ${set.rightReps ?? "—"}` : set.reps != null ? `${set.reps} reps` : null;
  return { status: "available", basis: "logged_actual", label: `Last logged ${date}: ${[load, reps].filter(Boolean).join(" · ")}`, suggested: { ...values, rir: null }, observed: values, provenance: { sourcePath: null, sourceLine: null, sourceDate: date, sourceSetId: set.id, evidenceKind: "logged_set", confidence: "high" } };
}
export function memorySet(set: SetEntry): ExerciseMemorySet {
  return { setNumber: set.setNumber, loadMode: set.loadMode, loadValue: set.loadValue, loadUnit: set.loadUnit, bandLabel: set.bandLabel, reps: set.reps, leftReps: set.leftReps, rightReps: set.rightReps, rir: set.rir, variation: typeof set.details.variation === "string" ? set.details.variation : null };
}
const repResult = (set: SetEntry) => set.leftReps != null || set.rightReps != null
  ? set.leftReps != null && set.rightReps != null ? Math.min(set.leftReps, set.rightReps) : null
  : set.reps;
const numericModes = new Set(["external_weight", "added_weight", "machine_assistance"]);
const normalizedLoad = (set: SetEntry) => set.loadValue! * (set.loadUnit === "kg" ? 2.2046226218 : 1);

/** Shared assembly after one set-based read. Never copies notes or timer state. */
export function assembleExerciseMemory(date: string, library: PrescriptionActivity[], rows: MemoryEvidence[]): Record<string, ExerciseMemory> {
  const byKey = new Map<string, MemoryEvidence[]>();
  for (const row of rows) {
    if (row.date >= date || !row.set.completedAt) continue;
    const list = byKey.get(row.set.exerciseKey) ?? [];
    list.push(row); byKey.set(row.set.exerciseKey, list);
  }
  return Object.fromEntries(library.map((activity) => {
    const evidence = (byKey.get(activity.key) ?? []).sort((a, b) => b.date.localeCompare(a.date) || b.set.blockId.localeCompare(a.set.blockId) || b.set.id - a.set.id);
    const last = evidence[0];
    const lastExposure = last ? { date: last.date, blockId: last.set.blockId, sets: evidence.filter((row) => row.date === last.date && row.set.blockId === last.set.blockId).sort((a, b) => a.set.setNumber - b.set.setNumber || a.set.id - b.set.id).map((row) => memorySet(row.set)) } : null;
    const mode = activity.loadReference?.mode ?? activity.baseline?.suggested.loadMode ?? last?.set.loadMode;
    const composite = activity.key.includes("_or_") || activity.details?.variationRequired === true;
    const eligible = composite || !mode || !numericModes.has(mode) ? [] : evidence.filter(({ set }) => set.loadMode === mode && Number.isFinite(set.loadValue) && set.loadValue! >= 0 && ["lb", "kg"].includes(set.loadUnit ?? "") && repResult(set) != null);
    eligible.sort((a, b) => (mode === "machine_assistance" ? 1 : -1) * (normalizedLoad(a.set) - normalizedLoad(b.set)) || repResult(b.set)! - repResult(a.set)! || b.date.localeCompare(a.date) || b.set.id - a.set.id);
    const winner = eligible[0];
    const record: ExerciseMemory["record"] = winner ? { kind: mode === "machine_assistance" ? "least_assistance" : "heaviest", date: winner.date, set: memorySet(winner.set) } : null;
    return [activity.key, { lastExposure, record }];
  }));
}
