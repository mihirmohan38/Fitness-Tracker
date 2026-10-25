import {
  blockOneMovementPolicy,
  lowerABlock,
  lowerBBlock,
  planForDay,
  type BlockOnePlan,
  type MovableDayName,
  type PlanBlock,
} from "@/data/block-1";

export type LowerVariant = "lower_a" | "lower_b";
export type BundleOrigin = { originDate: string; lowerVariant?: LowerVariant };
export type WeekMapping = Record<string, BundleOrigin>;
export type ScheduleRole = "movable_bundle" | "date_bound" | "fixed_event";
export type ResolvedPlanBlock = { block: PlanBlock; plannedDate: string; scheduledDate: string; role: ScheduleRole };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const MOVABLE_OFFSETS = [0, 1, 3, 4, 5] as const;

export function assertIsoDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Date must use YYYY-MM-DD.");
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error("Date must use YYYY-MM-DD.");
}

export function addCalendarDays(date: string, count: number): string {
  assertIsoDate(date);
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

export function calendarDaysBetween(from: string, to: string): number {
  assertIsoDate(from);
  assertIsoDate(to);
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function calendarDayName(date: string): string {
  assertIsoDate(date);
  return DAY_NAMES[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function chicagoDate(now?: Date): string {
  if (!now && process.env.TRAINING_LOG_TEST_TODAY) {
    assertIsoDate(process.env.TRAINING_LOG_TEST_TODAY);
    return process.env.TRAINING_LOG_TEST_TODAY;
  }
  const instant = now ?? new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function movableDates(weekStart: string): string[] {
  return MOVABLE_OFFSETS.map((offset) => addCalendarDays(weekStart, offset));
}

export function weekStartForDate(plan: BlockOnePlan, date: string): string {
  const offset = calendarDaysBetween(plan.startsOn, date);
  return addCalendarDays(plan.startsOn, Math.floor(offset / 7) * 7);
}

export function assertProgramWeek(plan: BlockOnePlan, weekStart: string): void {
  assertIsoDate(weekStart);
  const offset = calendarDaysBetween(plan.startsOn, weekStart);
  if (offset < 0 || offset >= plan.totalWeeks * 7 || offset % 7 !== 0 || calendarDayName(weekStart) !== "Sunday") {
    throw new Error("weekStart must be a Sunday in the active program.");
  }
}

export function parseWeekMapping(value: unknown, weekStart: string): WeekMapping {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Stored week adjustment is invalid.");
  const allowed = new Set(movableDates(weekStart));
  const mapping: WeekMapping = {};
  for (const [destination, raw] of Object.entries(value)) {
    if (!allowed.has(destination) || typeof raw !== "object" || raw == null || Array.isArray(raw)) throw new Error("Stored week adjustment is invalid.");
    const originDate = (raw as { originDate?: unknown }).originDate;
    const lowerVariant = (raw as { lowerVariant?: unknown }).lowerVariant;
    if (typeof originDate !== "string" || !allowed.has(originDate)) throw new Error("Stored week adjustment is invalid.");
    if (lowerVariant !== undefined && lowerVariant !== "lower_a" && lowerVariant !== "lower_b") throw new Error("Stored week adjustment is invalid.");
    if (lowerVariant !== undefined && calendarDayName(originDate) !== "Sunday") throw new Error("Stored week adjustment is invalid.");
    mapping[destination] = { originDate, ...(lowerVariant ? { lowerVariant } : {}) };
  }
  const origins = movableDates(weekStart).map((date) => mapping[date]?.originDate ?? date);
  if (new Set(origins).size !== origins.length || origins.some((date) => !allowed.has(date))) throw new Error("Stored week adjustment is invalid.");
  return mapping;
}

export function originForDate(weekStart: string, scheduledDate: string, mapping: WeekMapping): BundleOrigin {
  if (!movableDates(weekStart).includes(scheduledDate)) throw new Error("Date is not a movable program slot.");
  return mapping[scheduledDate] ?? { originDate: scheduledDate };
}

export function pinnedLowerVariant(plan: BlockOnePlan, originDate: string): LowerVariant | undefined {
  return plan.pinnedLowerVariants?.[originDate];
}

export function compactMapping(weekStart: string, expanded: Record<string, BundleOrigin>): WeekMapping {
  const compact: WeekMapping = {};
  for (const date of movableDates(weekStart)) {
    const value = expanded[date];
    if (!value) throw new Error("Week mapping is incomplete.");
    if (value.originDate !== date || value.lowerVariant) compact[date] = value;
  }
  return parseWeekMapping(compact, weekStart);
}

export function expandedMapping(weekStart: string, mapping: WeekMapping): Record<string, BundleOrigin> {
  const validated = parseWeekMapping(mapping, weekStart);
  return Object.fromEntries(movableDates(weekStart).map((date) => [date, validated[date] ?? { originDate: date }]));
}

function movableKeys(dayName: string): readonly string[] {
  return blockOneMovementPolicy[dayName.toLowerCase() as MovableDayName] ?? [];
}

export function dayBlocks(name: string, lower: LowerVariant, plan?: BlockOnePlan): PlanBlock[] {
  if (!plan) return planForDay(name, lower);
  const blocks = plan.schedule[name.toLowerCase()] ?? plan.schedule[name] ?? [];
  if (name !== "Sunday") return blocks;
  const variants = (plan as BlockOnePlan & { lowerVariants?: PlanBlock[] }).lowerVariants;
  const stored = variants?.find((block) => block.key === lower) ?? blocks.find((block) => block.key === lower);
  // Legacy program JSON stored only Lower A in schedule. Lower B's immutable
  // pre-snapshot definition predates warm-up/guidance publication.
  const fallback = structuredClone(lower === "lower_a" ? lowerABlock : lowerBBlock);
  fallback.activities = fallback.activities.filter((activity) => activity.key !== "warmup").map((activity) => { const copy = { ...activity }; delete copy.guidance; return copy; });
  const selected = stored ?? fallback;
  return blocks.map((block) => ["lower_a", "lower_b"].includes(block.key) ? selected : block);
}

/** A materialized lower workout keeps its identity after older actuals are corrected. */
export function preserveLowerIdentity(resolved: ResolvedPlanBlock[], plan: BlockOnePlan, storedKeys: string[]): ResolvedPlanBlock[] {
  const stored = storedKeys.find((key) => key === "lower_a" || key === "lower_b") as LowerVariant | undefined;
  if (!stored) return resolved;
  const prescribed = dayBlocks("Sunday", stored, plan).find((block) => block.key === stored);
  if (!prescribed) throw new Error("The stored lower workout prescription is unavailable.");
  return resolved.map((item) => ["lower_a", "lower_b"].includes(item.block.key) ? { ...item, block: prescribed } : item);
}

export function bundleBlocks(origin: BundleOrigin, plan?: BlockOnePlan): PlanBlock[] {
  const name = calendarDayName(origin.originDate);
  const lower = origin.lowerVariant ?? "lower_a";
  const keys = new Set(movableKeys(name));
  return dayBlocks(name, lower, plan).filter((block) => keys.has(block.key));
}

export function dateBoundBlocks(scheduledDate: string, plan?: BlockOnePlan): ResolvedPlanBlock[] {
  const name = calendarDayName(scheduledDate);
  const movable = new Set(movableKeys(name));
  return dayBlocks(name, "lower_a", plan).filter((block) => !movable.has(block.key)).map((block) => ({
    block,
    plannedDate: scheduledDate,
    scheduledDate,
    role: block.key === "boxing_class" || block.key === "handstand_session" ? "fixed_event" : "date_bound",
  }));
}

export function resolvedBlocksForDate(
  weekStart: string,
  scheduledDate: string,
  mapping: WeekMapping,
  unresolvedLower: LowerVariant,
  plan?: BlockOnePlan,
): ResolvedPlanBlock[] {
  const isMovable = movableDates(weekStart).includes(scheduledDate);
  const origin = isMovable ? originForDate(weekStart, scheduledDate, mapping) : null;
  const movable = origin
    ? bundleBlocks({ ...origin, ...(calendarDayName(origin.originDate) === "Sunday" ? { lowerVariant: origin.lowerVariant ?? unresolvedLower } : {}) }, plan)
      .map((block) => ({ block, plannedDate: origin.originDate, scheduledDate, role: "movable_bundle" as const }))
    : [];
  return [...movable, ...dateBoundBlocks(scheduledDate, plan)];
}

export function mappingChangedDates(weekStart: string, left: WeekMapping, right: WeekMapping): [string, string] {
  const a = expandedMapping(weekStart, left);
  const b = expandedMapping(weekStart, right);
  const changed = movableDates(weekStart).filter((date) => JSON.stringify(a[date]) !== JSON.stringify(b[date]));
  if (changed.length !== 2) throw new Error("Stored Undo mapping is invalid.");
  return [changed[0], changed[1]];
}
