import type { TrainingBlock, WeekScheduleDay, WeekScheduleResponse } from "@/lib/contracts";
import { dateLabel } from "./format";

export function bundleNames(day: WeekScheduleDay): string[] {
  return day.movableBundle?.blocks.map((block) => `${block.required ? "" : "Optional "}${block.name.toLowerCase() === "walk" ? "walk" : block.name}`) ?? [];
}

export function secondaryWork(day: WeekScheduleDay): string {
  return day.movableBundle ? day.movableBundle.blocks.filter((block) => block.key !== day.movableBundle!.mainBlockKey).map((block) => `${block.required ? "" : "Optional "}${block.name.toLowerCase() === "walk" ? "walk" : block.name}`).join(", ") : day.anchoredBlocks.filter((block) => block.reason !== "daily").map((block) => block.name).join(", ");
}

export function adjustmentDayName(day: WeekScheduleDay): string {
  return [dateLabel(day.date), day.movableBundle?.name ?? day.focus, secondaryWork(day)].filter(Boolean).join(" · ");
}

export function unavailableCopy(day: WeekScheduleDay, sourceDate?: string): string | null {
  if (day.date === sourceDate) return "Selected day";
  if (day.unavailableReason === "past_or_today") return "Today or earlier";
  if (day.unavailableReason === "day_edited") return "This day has a one-day workout edit";
  if (day.unavailableReason === "bundle_started") return "Training already started or recorded";
  if (day.unavailableReason === "fixed_day") return day.dayName === "Tuesday" ? "Fixed: linked next-morning knee check" : "Fixed class day";
  if (day.unavailableReason === "other_plan") return "Follows a different plan";
  if (day.unavailableReason === "queue_plan") return "Queue plan: workouts have no fixed days";
  return null;
}

export function undoUnavailableCopy(reason: NonNullable<WeekScheduleResponse["undo"]>["unavailableReason"]): string {
  if (reason === "day_edited") return "Undo unavailable: restore the one-day workout edit first.";
  if (reason === "other_plan") return "Undo unavailable: one of these days follows a different plan.";
  return "Undo unavailable: training started or a date has passed.";
}

export function swapReceipt(schedule: WeekScheduleResponse): string | null {
  return schedule.undo ? `${schedule.undo.dates.map((date) => dateLabel(date, "short")).join(" ↔ ")} swapped.` : null;
}

export function movedFrom(block: Pick<TrainingBlock, "schedule">): string | null {
  return block.schedule?.adjusted ? `Moved from ${dateLabel(block.schedule.plannedDate, "short")}` : null;
}

export function adjustmentError(status?: number): string {
  if (status === 409) return "This week changed. Review it again before swapping.";
  if (status === 400) return "One of these days is no longer available. Choose again.";
  return "Could not confirm the change. Reload this week before trying again.";
}

/** A queue plan has no swaps: every day of its week says so, and Today offers no Adjust week. */
export function canAdjustWeek(schedule: WeekScheduleResponse): boolean {
  return !schedule.days.length || !schedule.days.every((day) => day.unavailableReason === "queue_plan");
}
