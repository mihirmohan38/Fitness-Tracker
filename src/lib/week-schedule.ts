import {
  blockOneMovementPolicy,
  lowerABlock,
  lowerBBlock,
  planForDay,
  type BlockOnePlan,
  type MovableDayName,
  type PlanBlock,
} from "@/data/block-1";

/** Key of the workout chosen from a rotation. Named for the original Lower A / Lower B rotation. */
export type LowerVariant = string;
export type BundleOrigin = { originDate: string; lowerVariant?: LowerVariant };
export type WeekMapping = Record<string, BundleOrigin>;
export type ScheduleRole = "movable_bundle" | "date_bound" | "fixed_event";
export type ResolvedPlanBlock = { block: PlanBlock; plannedDate: string; scheduledDate: string; role: ScheduleRole };
/** A rotation with its variant keys in turn order. */
export type PlanRotation = { day: string; variants: PlanBlock[]; keys: string[] };
/** One completed workout that belongs to a rotation; the history a rotation advances on. */
export type RotationCompletion = { date: string; blockKey: string };

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const LEGACY_ROTATION_KEYS = ["lower_a", "lower_b"] as const;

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

export const DEFAULT_TIME_ZONE = "America/Chicago";

/**
 * Today's calendar date in a plan's time zone. A plan without one (Block 1)
 * uses Chicago, as the app always has. TRAINING_LOG_TEST_TODAY pins the date in tests.
 */
export function planToday(plan?: { timezone?: string } | null, now?: Date): string {
  if (!now && process.env.TRAINING_LOG_TEST_TODAY) {
    assertIsoDate(process.env.TRAINING_LOG_TEST_TODAY);
    return process.env.TRAINING_LOG_TEST_TODAY;
  }
  const format = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now ?? new Date());
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(plan?.timezone || DEFAULT_TIME_ZONE);
  } catch {
    // A stored zone this runtime does not know must not take the app down.
    parts = format(DEFAULT_TIME_ZONE);
  }
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/**
 * The first date a newly saved plan takes over untouched stored days: the
 * later of its `startsOn` and today, taking today in whichever of the old and
 * new plans' zones is further ahead. Days before it keep the plan they were
 * stored under, so a plan that starts later never orphans an earlier day.
 */
export function releaseCutoff(next: { startsOn: string; timezone?: string }, previous: { timezone?: string } | null, now?: Date): string {
  return [next.startsOn, planToday(next, now), ...(previous ? [planToday(previous, now)] : [])].sort().at(-1)!;
}

export function chicagoDate(now?: Date): string {
  return planToday(null, now);
}

/**
 * Plan rules. A plan published before per-user plans has no `movement` or
 * `rotations`; it gets Block 1's rules, so stored programs behave exactly as
 * they always have.
 */
function scheduleFor(plan: BlockOnePlan | undefined, dayName: string): PlanBlock[] {
  if (!plan) return planForDay(dayName, "lower_a");
  return plan.schedule[dayName.toLowerCase()] ?? plan.schedule[dayName] ?? [];
}

function legacyRotationVariant(plan: BlockOnePlan | undefined, key: string): PlanBlock {
  if (!plan) return key === "lower_a" ? lowerABlock : lowerBBlock;
  const stored = plan.lowerVariants?.find((block) => block.key === key) ?? scheduleFor(plan, "sunday").find((block) => block.key === key);
  if (stored) return stored;
  // Legacy program JSON stored only Lower A in schedule. Lower B's immutable
  // pre-snapshot definition predates warm-up/guidance publication.
  const fallback = structuredClone(key === "lower_a" ? lowerABlock : lowerBBlock);
  fallback.activities = fallback.activities.filter((activity) => activity.key !== "warmup").map((activity) => { const copy = { ...activity }; delete copy.guidance; return copy; });
  return fallback;
}

export function planRotations(plan?: BlockOnePlan): PlanRotation[] {
  if (plan?.rotations) {
    return plan.rotations.map((rotation) => ({ day: rotation.day.toLowerCase(), variants: rotation.variants, keys: rotation.variants.map((block) => block.key) }));
  }
  if (!scheduleFor(plan, "sunday").some((block) => (LEGACY_ROTATION_KEYS as readonly string[]).includes(block.key))) return [];
  return [{ day: "sunday", variants: LEGACY_ROTATION_KEYS.map((key) => legacyRotationVariant(plan, key)), keys: [...LEGACY_ROTATION_KEYS] }];
}

export function rotationForDay(plan: BlockOnePlan | undefined, dayName: string): PlanRotation | null {
  return planRotations(plan).find((rotation) => rotation.day === dayName.toLowerCase()) ?? null;
}

/** Every workout key that takes part in any rotation of this plan. */
export function rotationKeys(plan?: BlockOnePlan): string[] {
  return planRotations(plan).flatMap((rotation) => rotation.keys);
}

/**
 * The variant a rotation is on for `originDate`: one step per workout of that
 * rotation completed before the date. Null when the weekday has no rotation.
 */
export function rotationVariantBefore(plan: BlockOnePlan | undefined, originDate: string, completions: readonly RotationCompletion[]): LowerVariant | null {
  const rotation = rotationForDay(plan, calendarDayName(originDate));
  if (!rotation) return null;
  const keys = new Set(rotation.keys);
  const completed = completions.filter((item) => item.date < originDate && keys.has(item.blockKey)).length;
  return rotation.keys[completed % rotation.keys.length];
}

function movableKeys(plan: BlockOnePlan | undefined, dayName: string): readonly string[] {
  const day = dayName.toLowerCase();
  const listed: readonly string[] = plan?.movement ? plan.movement[day] ?? [] : blockOneMovementPolicy[day as MovableDayName] ?? [];
  const rotation = rotationForDay(plan, day);
  // A rotation moves as a whole: naming one variant makes every variant movable.
  return rotation && listed.some((key) => rotation.keys.includes(key)) ? [...new Set([...listed, ...rotation.keys])] : listed;
}

/** Every workout key that can move in a week swap under this plan. */
export function allMovableKeys(plan?: BlockOnePlan): string[] {
  return [...new Set(DAY_NAMES.flatMap((name) => movableKeys(plan, name)))];
}

export function movableDates(weekStart: string, plan?: BlockOnePlan): string[] {
  return DAY_NAMES.flatMap((name, offset) => movableKeys(plan, name).length ? [addCalendarDays(weekStart, offset)] : []);
}

export function weekStartForDate(plan: BlockOnePlan, date: string): string {
  const offset = calendarDaysBetween(plan.startsOn, date);
  return addCalendarDays(plan.startsOn, Math.floor(offset / 7) * 7);
}

export function assertProgramWeek(plan: BlockOnePlan, weekStart: string): void {
  assertIsoDate(weekStart);
  const offset = calendarDaysBetween(plan.startsOn, weekStart);
  if (offset < 0 || offset % 7 !== 0 || calendarDayName(weekStart) !== "Sunday") {
    throw new Error("weekStart must be a Sunday in the active program.");
  }
}

export function parseWeekMapping(value: unknown, weekStart: string, plan?: BlockOnePlan): WeekMapping {
  if (value == null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error("Stored week adjustment is invalid.");
  const allowed = new Set(movableDates(weekStart, plan));
  const mapping: WeekMapping = {};
  for (const [destination, raw] of Object.entries(value)) {
    if (!allowed.has(destination) || typeof raw !== "object" || raw == null || Array.isArray(raw)) throw new Error("Stored week adjustment is invalid.");
    const originDate = (raw as { originDate?: unknown }).originDate;
    const lowerVariant = (raw as { lowerVariant?: unknown }).lowerVariant;
    if (typeof originDate !== "string" || !allowed.has(originDate)) throw new Error("Stored week adjustment is invalid.");
    if (lowerVariant !== undefined) {
      const rotation = rotationForDay(plan, calendarDayName(originDate));
      if (typeof lowerVariant !== "string" || !rotation?.keys.includes(lowerVariant)) throw new Error("Stored week adjustment is invalid.");
    }
    mapping[destination] = { originDate, ...(lowerVariant ? { lowerVariant: lowerVariant as string } : {}) };
  }
  const origins = movableDates(weekStart, plan).map((date) => mapping[date]?.originDate ?? date);
  if (new Set(origins).size !== origins.length || origins.some((date) => !allowed.has(date))) throw new Error("Stored week adjustment is invalid.");
  return mapping;
}

export function originForDate(weekStart: string, scheduledDate: string, mapping: WeekMapping, plan?: BlockOnePlan): BundleOrigin {
  if (!movableDates(weekStart, plan).includes(scheduledDate)) throw new Error("Date is not a movable program slot.");
  return mapping[scheduledDate] ?? { originDate: scheduledDate };
}

export function pinnedLowerVariant(plan: BlockOnePlan, originDate: string): LowerVariant | undefined {
  return plan.pinnedVariants?.[originDate] ?? plan.pinnedLowerVariants?.[originDate];
}

export function compactMapping(weekStart: string, expanded: Record<string, BundleOrigin>, plan?: BlockOnePlan): WeekMapping {
  const compact: WeekMapping = {};
  for (const date of movableDates(weekStart, plan)) {
    const value = expanded[date];
    if (!value) throw new Error("Week mapping is incomplete.");
    if (value.originDate !== date || value.lowerVariant) compact[date] = value;
  }
  return parseWeekMapping(compact, weekStart, plan);
}

export function expandedMapping(weekStart: string, mapping: WeekMapping, plan?: BlockOnePlan): Record<string, BundleOrigin> {
  const validated = parseWeekMapping(mapping, weekStart, plan);
  return Object.fromEntries(movableDates(weekStart, plan).map((date) => [date, validated[date] ?? { originDate: date }]));
}

/** The weekday's workouts with its rotation, if any, resolved to `variant` (the first variant when omitted). */
export function dayBlocks(name: string, variant: LowerVariant | null | undefined, plan?: BlockOnePlan): PlanBlock[] {
  const blocks = scheduleFor(plan, name);
  const rotation = rotationForDay(plan, name);
  if (!rotation) return blocks;
  const selected = rotation.variants.find((block) => block.key === variant) ?? rotation.variants[0];
  return blocks.map((block) => rotation.keys.includes(block.key) ? selected : block);
}

/** A materialized rotation workout keeps its identity after older actuals are corrected. */
export function preserveLowerIdentity(resolved: ResolvedPlanBlock[], plan: BlockOnePlan, storedKeys: string[]): ResolvedPlanBlock[] {
  const rotation = planRotations(plan).find((candidate) => storedKeys.some((key) => candidate.keys.includes(key)));
  if (!rotation) return resolved;
  const stored = storedKeys.find((key) => rotation.keys.includes(key));
  const prescribed = rotation.variants.find((block) => block.key === stored);
  if (!prescribed) throw new Error("The stored lower workout prescription is unavailable.");
  return resolved.map((item) => rotation.keys.includes(item.block.key) ? { ...item, block: prescribed } : item);
}

export function bundleBlocks(origin: BundleOrigin, plan?: BlockOnePlan): PlanBlock[] {
  const name = calendarDayName(origin.originDate);
  const keys = new Set(movableKeys(plan, name));
  return dayBlocks(name, origin.lowerVariant, plan).filter((block) => keys.has(block.key));
}

export function dateBoundBlocks(scheduledDate: string, plan?: BlockOnePlan, variant?: LowerVariant | null): ResolvedPlanBlock[] {
  const name = calendarDayName(scheduledDate);
  const movable = new Set(movableKeys(plan, name));
  return dayBlocks(name, variant, plan).filter((block) => !movable.has(block.key)).map((block) => ({
    block,
    plannedDate: scheduledDate,
    scheduledDate,
    role: block.key === "boxing_class" || block.key === "handstand_session" ? "fixed_event" : "date_bound",
  }));
}

/**
 * `unresolvedVariant` is the rotation variant for the date whose workouts are
 * shown: the bundle's origin date on a movable day, the date itself otherwise.
 */
export function resolvedBlocksForDate(
  weekStart: string,
  scheduledDate: string,
  mapping: WeekMapping,
  unresolvedVariant: LowerVariant | null | undefined,
  plan?: BlockOnePlan,
): ResolvedPlanBlock[] {
  const isMovable = movableDates(weekStart, plan).includes(scheduledDate);
  const origin = isMovable ? originForDate(weekStart, scheduledDate, mapping, plan) : null;
  const movable = origin
    ? bundleBlocks({ ...origin, ...(rotationForDay(plan, calendarDayName(origin.originDate)) ? { lowerVariant: origin.lowerVariant ?? unresolvedVariant ?? undefined } : {}) }, plan)
      .map((block) => ({ block, plannedDate: origin.originDate, scheduledDate, role: "movable_bundle" as const }))
    : [];
  // A stored plan may list a key as movable on one day and fixed on another; the date can hold it only once.
  const moved = new Set(movable.map((item) => item.block.key));
  return [...movable, ...dateBoundBlocks(scheduledDate, plan, isMovable ? undefined : unresolvedVariant).filter((item) => !moved.has(item.block.key))];
}

export function mappingChangedDates(weekStart: string, left: WeekMapping, right: WeekMapping, plan?: BlockOnePlan): [string, string] {
  const a = expandedMapping(weekStart, left, plan);
  const b = expandedMapping(weekStart, right, plan);
  const changed = movableDates(weekStart, plan).filter((date) => JSON.stringify(a[date]) !== JSON.stringify(b[date]));
  if (changed.length !== 2) throw new Error("Stored Undo mapping is invalid.");
  return [changed[0], changed[1]];
}
