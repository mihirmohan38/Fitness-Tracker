import type { BlockStatus, PrescriptionActivity, SetEntry, TrainingBlock } from "@/lib/contracts";

/** The zone "today" uses when the plan names none. Matches the server's default. */
const DEFAULT_TIME_ZONE = "America/Chicago";
const isoDate = (timeZone: string, now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

/**
 * Today's date (YYYY-MM-DD) by this device's clock, in the plan's time zone.
 * The server supplies the zone; the browser supplies the clock. A missing or
 * unknown zone falls back to Chicago rather than breaking the page.
 */
export function todayIn(timeZone?: string, now: Date = new Date()): string {
  if (!timeZone) return isoDate(DEFAULT_TIME_ZONE, now);
  try { return isoDate(timeZone, now); } catch { return isoDate(DEFAULT_TIME_ZONE, now); }
}
export function dateLabel(date: string, weekday: "long" | "short" = "long") { return new Intl.DateTimeFormat("en-US", { weekday, month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)); }
export function clock(seconds: number) { const safe = Math.max(0, Math.ceil(seconds)); return `${Math.floor(safe / 60).toString().padStart(2, "0")}:${(safe % 60).toString().padStart(2, "0")}`; }
export function range(value?: { min: number; max: number }) { return value ? value.min === value.max ? String(value.min) : `${value.min}–${value.max}` : ""; }
export function duration(value?: number | { min: number; max: number }) { if (!value) return ""; const min = typeof value === "number" ? value : value.min; const max = typeof value === "number" ? value : value.max; return min >= 60 ? `${range({ min: Math.round(min / 60), max: Math.round(max / 60) })} min` : `${range({ min, max })} sec`; }
export function target(activity: PrescriptionActivity) { return [activity.type === "warmup" ? "Open timer" : activity.sets ? `${range(activity.sets)} sets` : null, activity.reps ? `${range(activity.reps)} reps${activity.reps.perSide ? " each side" : ""}` : null, duration(activity.durationSeconds), activity.rir ? `${range(activity.rir)} RIR` : null, activity.details?.qualitySets ? "Quality sets" : null].filter(Boolean).join(" · ") || (activity.type === "check_in" ? "Severity and an optional note" : "Record completion"); }
export function loadLabel(set: Pick<SetEntry, "loadMode" | "loadValue" | "loadUnit" | "bandLabel">) { if (set.loadMode === "named_band_assistance") return set.bandLabel || "Band not recorded"; if (set.loadMode === "bodyweight") return "Bodyweight"; if (set.loadMode === "no_load") return "No load"; if (set.loadValue === null) return "Load not recorded"; return `${set.loadMode === "added_weight" ? "+" : ""}${set.loadValue} ${set.loadUnit ?? ""}${set.loadMode === "machine_assistance" ? " assistance" : ""}`; }
export function resultLabel(set: SetEntry) { return [loadLabel(set), set.leftReps !== null || set.rightReps !== null ? `L ${set.leftReps ?? "—"} / R ${set.rightReps ?? "—"}` : set.reps !== null ? `${set.reps} reps` : set.details.durationSeconds ? `${set.details.durationSeconds} sec` : "", set.rir !== null ? `${set.rir} RIR` : null].filter(Boolean).join(" · "); }
export function statusLabel(status: BlockStatus) { return ({ not_started: "Not started", in_progress: "In progress", complete: "Complete", partial: "Partial", skipped: "Skipped", replaced: "Replaced" })[status]; }
export function blockHref(block: TrainingBlock) { return `/${block.kind === "flexibility" ? "flexibility" : "workout"}/${encodeURIComponent(block.id)}`; }
export function exerciseDone(block: TrainingBlock, activity: PrescriptionActivity) { if (activity.sets) return block.actual.sets.filter((entry) => entry.exerciseKey === activity.key && entry.completedAt).length >= activity.sets.min; return block.actual.activities.some((entry) => entry.activityKey === activity.key && entry.status === "complete"); }
export function completedSummary(block: TrainingBlock, activity: PrescriptionActivity) { if (activity.sets) { const sets = block.actual.sets.filter((entry) => entry.exerciseKey === activity.key && entry.completedAt); const last = sets.at(-1); return last ? `${sets.length} sets · Last: ${resultLabel(last)}` : "No sets recorded"; } const entry = block.actual.activities.find((entry) => entry.activityKey === activity.key); return entry?.durationSeconds ? `${clock(entry.durationSeconds)} recorded` : "Complete"; }
export function weekRange(date = todayIn()) { const start = new Date(`${date}T12:00:00Z`); const weekday = start.getUTCDay(); start.setUTCDate(start.getUTCDate() - weekday); const end = new Date(start); end.setUTCDate(end.getUTCDate() + 6); return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) }; }
