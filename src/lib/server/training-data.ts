import { and, asc, desc, eq, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { blockOnePlan, type BlockOnePlan, type PlanBlock } from "@/data/block-1";
import { getDatabase, type TrainingDatabase } from "@/db/client";
import { activities, blocks, days, programs, sets, weekAdjustments, type ActivityRow, type BlockRow, type SetRow } from "@/db/schema";
import { applySessionOperation, createSessionPrescription, parseSessionPrescription, programExerciseLibrary, requiredSessionChangesComplete, snapshotActivity, WorkoutConflictError, PrescriptionValidationError } from "./session-prescription";
import { assembleExerciseMemory, baselineFromEvidence } from "./exercise-memory";
import { applyDayWorkoutOperation, createDayWorkoutPrescription, dayEditKeys, parseDayWorkoutPrescription, programWorkoutLibrary, resolvedDaySlots } from "./day-prescription";
import type { SessionPrescriptionInput, SessionPrescriptionResponse, SessionPrescriptionSnapshot } from "@/lib/contracts";
import type {
  ActivityEntry,
  ActivityWriteInput,
  ActivityWriteResponse,
  BlockMutationInput,
  BlockStatus,
  DayWorkoutMutationInput,
  DayWorkoutPrescription,
  DayWorkoutSlot,
  HistoryDay,
  HistoryResponse,
  ExerciseBaseline,
  JsonValue,
  PreviousPerformance,
  ProgramSummary,
  SetEntry,
  SetWriteInput,
  SetWriteResponse,
  TodayResponse,
  TrainingBlock,
  WeeklyReportResponse,
  WeekAdjustmentInput,
  WeekAdjustmentResponse,
  WeekScheduleDay,
  WeekScheduleResponse,
} from "@/lib/contracts";
import { BeforeProgramStartError, NoActiveProgramError, PlanConflictError, StaleDayError, StaleWeekError } from "@/lib/server/api";
import { validatePlan } from "@/lib/server/plan-validation";
import {
  addCalendarDays,
  anchoredReason,
  assertIsoDate,
  isOpenQueuePreview,
  isQueuePlan,
  QUEUE_PLAN_SWAP,
  queueKeys,
  queueWeekDay,
  type QueueDay,
  type RotationCompletion,
  assertProgramWeek,
  bundleBlocks,
  calendarDayName,
  calendarDaysBetween,
  planToday,
  DEFAULT_TIME_ZONE,
  compactMapping,
  dateBoundBlocks,
  expandedMapping,
  mappingChangedDates,
  allMovableKeys,
  movableDates,
  planRotations,
  rotationForDay,
  originForDate,
  parseWeekMapping,
  pinnedLowerVariant,
  resolvedBlocksForDate,
  preserveLowerIdentity,
  releaseCutoff,
  weekStartForDate,
  type BundleOrigin,
  type WeekMapping,
  type ResolvedPlanBlock,
} from "@/lib/week-schedule";

const terminalStatuses = new Set<BlockStatus>(["complete", "partial", "skipped", "replaced"]);
const OTHER_PLAN_SWAP = "That day follows a different plan and cannot be swapped.";
const OTHER_PLAN_UNDO = "Undo is no longer available because a date follows a different plan.";
function readyDb(db?: TrainingDatabase): TrainingDatabase {
  return db ?? getDatabase();
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

const virtualBlockId = (date: string, blockKey: string): string => `${date}_${blockKey}`;
function virtualBlockReference(id: string): { date: string; blockKey: string } | null {
  const match = /^(\d{4}-\d{2}-\d{2})_(.+)$/.exec(id);
  if (!match) return null;
  assertIsoDate(match[1]);
  return { date: match[1], blockKey: match[2] };
}

function dayName(date: string): string {
  return calendarDayName(date);
}

function daysBetween(from: string, to: string): number {
  return calendarDaysBetween(from, to);
}

function addDays(date: string, count: number): string {
  return addCalendarDays(date, count);
}

export function assertDate(value: string): void {
  assertIsoDate(value);
}

function activePlan(db: TrainingDatabase): BlockOnePlan {
  const row = db.select().from(programs).where(eq(programs.active, true)).get();
  if (!row) throw new NoActiveProgramError();
  return parseJson<BlockOnePlan>(row.planJson, blockOnePlan);
}

function planForDate(db: TrainingDatabase, date: string): BlockOnePlan {
  const stored = db.select({ planJson: programs.planJson }).from(days).innerJoin(programs, eq(programs.id, days.programId)).where(eq(days.date, date)).get();
  return stored ? parseJson<BlockOnePlan>(stored.planJson, blockOnePlan) : activePlan(db);
}

function programSummary(plan: BlockOnePlan, date: string): ProgramSummary {
  const weekNumber = Math.floor(daysBetween(plan.startsOn, date) / 7) + 1;
  return {
    id: plan.id,
    name: plan.name,
    version: plan.version,
    startsOn: plan.startsOn,
    weekNumber,
    totalWeeks: plan.totalWeeks,
    isCalibration: plan.calibrationWeeks.includes(weekNumber),
  };
}

/** The variant the origin date's rotation is on, one step per rotation workout completed before it. */
function rotationVariantForDate(db: TrainingDatabase, plan: BlockOnePlan, originDate: string): string | null {
  const rotation = rotationForDay(plan, calendarDayName(originDate));
  if (!rotation) return null;
  const completed = db
    .select({ count: sql<number>`count(*)` })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(lt(days.date, originDate), eq(blocks.status, "complete"), inArray(blocks.blockKey, rotation.keys)))
    .get()?.count ?? 0;
  return rotation.keys[Number(completed) % rotation.keys.length];
}

/** Every completed workout with one of the plan's queue keys: the history a queue plan's next-up comes from. */
function queueCompletions(db: TrainingDatabase, plan: BlockOnePlan): RotationCompletion[] {
  const keys = queueKeys(plan);
  if (!keys.length) return [];
  return db.select({ date: days.date, blockKey: blocks.blockKey }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(eq(blocks.status, "complete"), inArray(blocks.blockKey, keys))).all();
}

/** Workout keys a date holds: its stored blocks, whatever their status, and its one-day edit's workouts. */
function storedKeysForDate(db: TrainingDatabase, date: string): string[] {
  const stored = db.select({ key: blocks.blockKey }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId)).where(eq(days.date, date)).all().map((row) => row.key);
  const edit = db.select({ json: days.workoutPrescriptionJson }).from(days).where(eq(days.date, date)).get()?.json;
  return [...stored, ...dayEditKeys(edit)];
}

/** What a queue plan needs to resolve `date`; undefined for a weekly plan. */
function queueDayFor(db: TrainingDatabase, plan: BlockOnePlan, date: string): QueueDay | undefined {
  if (!isQueuePlan(plan)) return undefined;
  return { today: planToday(plan), storedKeys: storedKeysForDate(db, date), completions: queueCompletions(db, plan) };
}

function readMapping(db: TrainingDatabase, plan: BlockOnePlan, weekStart: string): { mapping: WeekMapping; previous: WeekMapping | null; revision: number } {
  const row = db.select().from(weekAdjustments).where(and(eq(weekAdjustments.programId, plan.id), eq(weekAdjustments.weekStart, weekStart))).get();
  return row
    ? { mapping: parseWeekMapping(parseJson(row.mappingJson, null), weekStart, plan), previous: row.previousMappingJson ? parseWeekMapping(parseJson(row.previousMappingJson, null), weekStart, plan) : null, revision: row.revision }
    : { mapping: {}, previous: null, revision: 0 };
}

function resolvedPlan(db: TrainingDatabase, plan: BlockOnePlan, date: string, mapping?: WeekMapping): ResolvedPlanBlock[] {
  const weekStart = weekStartForDate(plan, date);
  const saved = mapping ?? readMapping(db, plan, weekStart).mapping;
  const origin = movableDates(weekStart, plan).includes(date) ? originForDate(weekStart, date, saved, plan) : null;
  const lowerDate = origin?.originDate ?? date;
  const lower = origin?.lowerVariant ?? pinnedLowerVariant(plan, lowerDate) ?? rotationVariantForDate(db, plan, lowerDate);
  return resolvedBlocksForDate(weekStart, date, saved, lower, plan, queueDayFor(db, plan, date));
}

function pristineBlock(db: TrainingDatabase, block: BlockRow): boolean {
  if (block.status !== "not_started" || block.startedAt || block.completedAt || block.replacement || block.note?.trim() || block.sessionPrescriptionJson) return false;
  if (db.select({ id: sets.id }).from(sets).where(eq(sets.blockId, block.id)).limit(1).get()) return false;
  return !db.select({ id: activities.id }).from(activities).where(eq(activities.blockId, block.id)).limit(1).get();
}

/**
 * Stores the date's planned blocks. A queue workout is stored only when it is
 * the one being acted on (`materializeKey`): a stored queue workout fixes what
 * the date shows, so starting the day's fixed Mobility must not also pin the
 * next-up workout to a day on which it may never be trained.
 */
function reconcileDay(db: TrainingDatabase, plan: BlockOnePlan, date: string, mapping: WeekMapping, materializeKey?: string): { id: string; plannedBlocks: PlanBlock[] } {
  const id = `day_${date}`;
  db.insert(days).values({ id, date, programId: plan.id }).onConflictDoNothing().run();
  const resolved = resolvedPlan(db, plan, date, mapping);
  const expected = new Map(resolved.map((item) => [item.block.key, item]));
  const knownMovable = new Set<string>(allMovableKeys(plan));
  for (const existing of db.select().from(blocks).where(eq(blocks.dayId, id)).all()) {
    if (expected.has(existing.blockKey) || !knownMovable.has(existing.blockKey)) continue;
    if (!pristineBlock(db, existing)) throw new Error("Training already started or recorded.");
    db.delete(blocks).where(eq(blocks.id, existing.id)).run();
  }
  const queued = new Set(queueKeys(plan));
  for (const item of resolved) {
    if (queued.has(item.block.key) && item.block.key !== materializeKey) continue;
    const existing = db.select().from(blocks).where(and(eq(blocks.dayId, id), eq(blocks.blockKey, item.block.key))).get();
    if (existing) continue;
    db.insert(blocks).values({
      id: virtualBlockId(date, item.block.key),
      dayId: id,
      blockKey: item.block.key,
      status: "not_started",
    }).run();
  }
  return { id, plannedBlocks: resolved.map((item) => item.block) };
}

function ensureDayInside(db: TrainingDatabase, date: string, materializeKey?: string): { id: string; plan: BlockOnePlan; plannedBlocks: PlanBlock[] } {
  assertDate(date);
  const plan = planForDate(db, date);
  const offset = daysBetween(plan.startsOn, date);
  if (offset < 0) throw new BeforeProgramStartError();
  const weekStart = weekStartForDate(plan, date);
  db.insert(weekAdjustments).values({ programId: plan.id, weekStart, mappingJson: "{}", revision: 0, updatedAt: new Date().toISOString() }).onConflictDoNothing().run();
  const result = reconcileDay(db, plan, date, readMapping(db, plan, weekStart).mapping, materializeKey);
  return { ...result, plan };
}


function setEntry(row: SetRow): SetEntry {
  return {
    id: row.id,
    blockId: row.blockId,
    exerciseKey: row.exerciseKey,
    setNumber: row.setNumber,
    loadMode: row.loadMode as SetEntry["loadMode"],
    loadValue: row.loadValue,
    loadUnit: row.loadUnit as SetEntry["loadUnit"],
    bandLabel: row.bandLabel,
    reps: row.reps,
    leftReps: row.leftReps,
    rightReps: row.rightReps,
    rir: row.rir,
    restSeconds: row.restSeconds,
    details: parseJson<Record<string, JsonValue>>(row.detailsJson, {}),
    completedAt: row.completedAt,
  };
}

function activityEntry(row: ActivityRow): ActivityEntry {
  return {
    id: row.id,
    blockId: row.blockId,
    activityKey: row.activityKey,
    status: row.status as BlockStatus,
    durationSeconds: row.durationSeconds,
    details: parseJson<Record<string, JsonValue>>(row.detailsJson, {}),
    completedAt: row.completedAt,
  };
}

function storedDayPrescription(db: TrainingDatabase, date: string): { prescription: DayWorkoutPrescription | null; revision: number } {
  const row = db.select({ json: days.workoutPrescriptionJson, revision: days.workoutPrescriptionRevision }).from(days).where(eq(days.date, date)).get();
  return { prescription: parseDayWorkoutPrescription(row?.json), revision: row?.revision ?? 0 };
}

function slotSchedule(db: TrainingDatabase, plan: BlockOnePlan, date: string, slot: DayWorkoutSlot): ResolvedPlanBlock {
  const defaultResolved = preserveLowerIdentity(resolvedPlan(db, plan, date), plan, slot.original ? [slot.original.key] : []);
  // A queue day resolves to the workout it holds, which after a change is the chosen one rather than the original.
  const original = (slot.original ? defaultResolved.find((item) => item.block.key === slot.original!.key) : null)
    ?? defaultResolved.find((item) => item.block.key === slot.effective.key);
  return {
    block: slot.effective as PlanBlock,
    plannedDate: original?.plannedDate ?? date,
    scheduledDate: date,
    role: original?.role ?? "movable_bundle",
  };
}

function findPlanBlock(db: TrainingDatabase, plan: BlockOnePlan, date: string, blockKey: string): ResolvedPlanBlock {
  const dayPrescription = storedDayPrescription(db, date).prescription;
  const slot = dayPrescription?.slots.find((item) => item.effective.key === blockKey);
  if (slot) return slotSchedule(db, plan, date, slot);
  const planned = preserveLowerIdentity(resolvedPlan(db, plan, date), plan, [blockKey]).find((item) => item.block.key === blockKey);
  if (!planned) throw new Error(`Block ${blockKey} is not prescribed for ${date}.`);
  return planned;
}

function previousPerformance(db: TrainingDatabase, row: BlockRow, date: string): PreviousPerformance | null {
  const previous = db
    .select({ block: blocks, date: days.date })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(eq(blocks.blockKey, row.blockKey), lt(days.date, date), sql`${blocks.status} != 'not_started'`))
    .orderBy(desc(days.date))
    .limit(1)
    .get();
  if (!previous) return null;
  return {
    date: previous.date,
    status: previous.block.status as BlockStatus,
    sets: db.select().from(sets).where(eq(sets.blockId, previous.block.id)).orderBy(asc(sets.exerciseKey), asc(sets.setNumber)).all().map(setEntry),
    activities: db.select().from(activities).where(eq(activities.blockId, previous.block.id)).orderBy(asc(activities.id)).all().map(activityEntry),
  };
}

function resolvedBaseline(db: TrainingDatabase, date: string, activity: PlanBlock["activities"][number]): ExerciseBaseline | undefined {
  if (!activity.baseline) return undefined;
  const latest = db
    .select({ set: sets, date: days.date })
    .from(sets)
    .innerJoin(blocks, eq(blocks.id, sets.blockId))
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(eq(sets.exerciseKey, activity.key), lt(days.date, date), sql`${sets.completedAt} is not null`))
    .orderBy(desc(days.date), desc(sets.completedAt), desc(sets.id))
    .limit(1)
    .get();
  if (!latest) return activity.baseline;
  const result = setEntry(latest.set);
  const loadLabel = result.loadMode === "named_band_assistance"
    ? result.bandLabel
    : result.loadMode === "added_weight" && result.loadValue != null
      ? `+${result.loadValue} ${result.loadUnit ?? ""}`.trim()
      : result.loadValue != null
        ? `${result.loadValue} ${result.loadUnit ?? ""}`.trim()
        : result.loadMode === "bodyweight"
          ? "bodyweight"
          : result.loadMode === "no_load"
            ? "no load"
            : null;
  const resultLabel = result.leftReps != null || result.rightReps != null
    ? `L ${result.leftReps ?? "—"} / R ${result.rightReps ?? "—"}`
    : result.reps != null
      ? `${result.reps} reps`
      : null;
  return {
    status: "available",
    basis: "logged_actual",
    label: `Last logged ${latest.date}: ${[loadLabel, resultLabel].filter(Boolean).join(" · ") || "completed set"}`,
    suggested: {
      loadMode: result.loadMode,
      loadValue: result.loadValue,
      loadUnit: result.loadUnit,
      bandLabel: result.bandLabel,
      reps: result.reps,
      leftReps: result.leftReps,
      rightReps: result.rightReps,
      rir: null,
    },
    observed: {
      loadMode: result.loadMode,
      loadValue: result.loadValue,
      loadUnit: result.loadUnit,
      bandLabel: result.bandLabel,
      reps: result.reps,
      leftReps: result.leftReps,
      rightReps: result.rightReps,
      rir: result.rir,
    },
    provenance: {
      sourcePath: null,
      sourceLine: null,
      sourceDate: latest.date,
      sourceSetId: result.id,
      evidenceKind: "logged_set",
      confidence: "high",
    },
  };
}

function hydrateBlock(db: TrainingDatabase, plan: BlockOnePlan, date: string, row: BlockRow, suppliedSlot?: DayWorkoutSlot): TrainingBlock {
  const daySlot = suppliedSlot ?? storedDayPrescription(db, date).prescription?.slots.find((item) => item.effective.key === row.blockKey);
  const resolved = daySlot ? slotSchedule(db, plan, date, daySlot) : findPlanBlock(db, plan, date, row.blockKey);
  const snapshot = parseSessionPrescription(row.sessionPrescriptionJson);
  const planned = snapshot ? { ...snapshot.block, activities: snapshot.slots.filter((slot) => slot.disposition === "active").map((slot) => slot.effective) } : resolved.block;
  return {
    id: row.id,
    dayId: row.dayId,
    blockKey: row.blockKey,
    name: planned.name,
    kind: planned.kind,
    status: row.status as BlockStatus,
    category: planned.category,
    required: planned.required,
    estimatedMinutes: planned.estimatedMinutes,
    summary: planned.summary,
    ...(planned.setupNotes ? { setupNotes: planned.setupNotes } : {}),
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    note: row.note,
    replacement: parseJson(row.replacement, null),
    sessionPrescription: snapshot,
    prescriptionRevision: row.prescriptionRevision ?? 0,
    prescription: { activities: planned.activities.map((activity) => ({ ...activity, baseline: resolvedBaseline(db, date, activity) })) },
    actual: {
      sets: db.select().from(sets).where(eq(sets.blockId, row.id)).orderBy(asc(sets.id)).all().map(setEntry),
      activities: db.select().from(activities).where(eq(activities.blockId, row.id)).orderBy(asc(activities.id)).all().map(activityEntry),
    },
    previousPerformance: previousPerformance(db, row, date),
    daySlotId: daySlot?.slotId ?? row.blockKey,
    dayProvenance: daySlot?.provenance ?? { kind: "prescribed" },
    schedule: {
      role: resolved.role,
      plannedDate: resolved.plannedDate,
      scheduledDate: date,
      adjusted: resolved.plannedDate !== date,
    },
  };
}


function projectedBlocksForDate(db: TrainingDatabase, plan: BlockOnePlan, date: string): TrainingBlock[] {
  let resolved = resolvedPlan(db, plan, date);
  const existing = new Map(
    db.select({ block: blocks })
      .from(blocks)
      .innerJoin(days, eq(days.id, blocks.dayId))
      .where(eq(days.date, date))
      .all()
      .map(({ block }) => [block.blockKey, block]),
  );
  resolved = preserveLowerIdentity(resolved, plan, [...existing.keys()]);
  const stored = storedDayPrescription(db, date).prescription;
  const slots = resolvedDaySlots(plan, date, resolved, stored);
  return slots.map((slot) => hydrateBlock(db, plan, date, existing.get(slot.effective.key) ?? {
    id: virtualBlockId(date, slot.effective.key),
    dayId: `day_${date}`,
    blockKey: slot.effective.key,
    status: "not_started",
    replacement: null,
    startedAt: null,
    completedAt: null,
    note: null,
    sessionPrescriptionJson: null,
    prescriptionRevision: 0,
  }, slot));
}

export function getToday(date: string, suppliedDb?: TrainingDatabase): TodayResponse {
  const db = readyDb(suppliedDb);
  assertDate(date);
  const plan = planForDate(db, date);
  const offset = daysBetween(plan.startsOn, date);
  if (offset < 0) throw new BeforeProgramStartError();
  const hydrated = projectedBlocksForDate(db, plan, date);
  const dayState = storedDayPrescription(db, date);
  const completedBlocks = hydrated.filter((block) => terminalStatuses.has(block.status));
  const open = hydrated.filter((block) => !terminalStatuses.has(block.status));
  const active = open.find((block) => block.status === "in_progress");
  const nextMain = active ?? open.find((block) => block.category === "main") ?? open.find((block) => block.required) ?? null;
  const required = hydrated.filter((block) => block.required);
  return {
    date,
    dayId: `day_${date}`,
    dayName: dayName(date),
    program: programSummary(plan, date),
    progress: {
      requiredCompleted: required.filter((block) => block.status === "complete" || block.status === "replaced").length,
      requiredTotal: required.length,
    },
    mainBlock: nextMain,
    laterBlocks: open.filter((block) => block.id !== nextMain?.id && block.category !== "optional"),
    optionalBlocks: open.filter((block) => block.id !== nextMain?.id && block.category === "optional"),
    completedBlocks,
    weekSchedule: weekSchedule(db, plan, weekStartForDate(plan, date), readMapping(db, plan, weekStartForDate(plan, date)), planToday(plan)),
    dayWorkoutPrescription: dayState.prescription,
    dayWorkoutRevision: dayState.revision,
    workoutLibrary: programWorkoutLibrary(plan),
  };
}

export function getBlock(blockId: string, suppliedDb?: TrainingDatabase): { block: TrainingBlock; date: string; program: ProgramSummary } {
  const db = readyDb(suppliedDb);
  const found = db.select({ block: blocks, date: days.date, planJson: programs.planJson,
    dayPrescriptionJson: days.workoutPrescriptionJson,
    mappingJson: sql<string | null>`(select wa.mapping_json from week_adjustments wa where wa.program_id=${days.programId} and wa.week_start=date(${days.date}, '-' || strftime('%w', ${days.date}) || ' days'))`,
  }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId)).innerJoin(programs, eq(programs.id, days.programId)).where(eq(blocks.id, blockId)).get();
  if (!found) throw new Error("Block not found.");
  const plan = parseJson<BlockOnePlan>(found.planJson, blockOnePlan);
  const row = found.block;
  const weekStart = weekStartForDate(plan, found.date);
  const mapping = parseWeekMapping(parseJson(found.mappingJson, null), weekStart, plan);
  const originDate = movableDates(weekStart, plan).includes(found.date) ? originForDate(weekStart, found.date, mapping, plan).originDate : found.date;
  const lower = planRotations(plan).some((rotation) => rotation.keys.includes(row.blockKey)) ? row.blockKey : rotationVariantForDate(db, plan, originDate);
  const daySlot = parseDayWorkoutPrescription(found.dayPrescriptionJson)?.slots.find((item) => item.effective.key === row.blockKey);
  const defaultResolved = preserveLowerIdentity(resolvedBlocksForDate(weekStart, found.date, mapping, lower, plan, queueDayFor(db, plan, found.date)), plan, [daySlot?.original?.key ?? row.blockKey]);
  const originalSchedule = daySlot ? (daySlot.original ? defaultResolved.find((item) => item.block.key === daySlot.original!.key) : null) ?? defaultResolved.find((item) => item.block.key === daySlot.effective.key) : null;
  const resolved = daySlot
    ? { block: daySlot.effective as PlanBlock, plannedDate: originalSchedule?.plannedDate ?? found.date, scheduledDate: found.date, role: originalSchedule?.role ?? "movable_bundle" as const }
    : defaultResolved.find((item) => item.block.key === row.blockKey);
  const snapshot = parseSessionPrescription(row.sessionPrescriptionJson);
  if (!resolved && !snapshot) throw new Error("Block is not prescribed for this day.");
  const planned = snapshot ? { ...snapshot.block, activities: snapshot.slots.filter((slot) => slot.disposition === "active").map((slot) => slot.effective) } : resolved!.block;
  const library = programExerciseLibrary(plan);
  for (const activity of planned.activities.filter((item) => item.type === "exercise")) if (!library.some((item) => item.key === activity.key)) library.push(activity);
  const tagged = db.$client.prepare(`with previous as (
    select b.id,b.status,d.date from blocks b join days d on d.id=b.day_id where b.block_key=? and d.date<? and b.status<>'not_started' order by d.date desc,b.id desc limit 1
  ) select 'set' as kind, ${sqliteSetJson("s")} as payload from sets s where s.block_id=?
    union all select 'activity',${sqliteActivityJson("a")} from activities a where a.block_id=?
    union all select 'previous',json_object('date',p.date,'status',p.status) from previous p
    union all select 'previous_set',${sqliteSetJson("s")} from sets s join previous p on p.id=s.block_id
    union all select 'previous_activity',${sqliteActivityJson("a")} from activities a join previous p on p.id=a.block_id
  `).all(row.blockKey, found.date, blockId, blockId) as Array<{ kind: string; payload: string }>;
  const evidence = db.$client.prepare(`with history as (
    select s.*,d.date,dense_rank() over(partition by s.exercise_key order by d.date desc,s.block_id desc) as exposure_rank,
      case when s.left_reps is not null or s.right_reps is not null then case when s.left_reps is not null and s.right_reps is not null then min(s.left_reps,s.right_reps) end else s.reps end as result_reps
    from sets s join blocks b on b.id=s.block_id join days d on d.id=b.day_id
    where d.date<? and s.completed_at is not null and s.exercise_key in (select value from json_each(?))
  ), records as (
    select h.*,row_number() over(partition by exercise_key,load_mode order by
      (case when load_mode='machine_assistance' then 1 else -1 end)*load_value*(case when load_unit='kg' then 2.2046226218 else 1 end),result_reps desc,date desc,id desc) as record_rank
    from history h where load_mode in ('external_weight','added_weight','machine_assistance') and load_value>=0 and load_value<1e999 and load_unit in ('lb','kg') and result_reps is not null
  ) select h.date,${sqliteSetJson("h")} as payload from history h where exposure_rank=1
    union select h.date,${sqliteSetJson("h")} from records h where record_rank=1
  `).all(found.date, JSON.stringify(library.map((activity) => activity.key))) as Array<{ date: string; payload: string }>;
  const prior = tagged.find((item) => item.kind === "previous");
  const memoryEvidence = evidence.map((item) => ({ date: item.date, set: setEntry(JSON.parse(item.payload)) }));
  const baselines = new Map<string, ExerciseBaseline>();
  for (const item of [...memoryEvidence].sort((a, b) => b.date.localeCompare(a.date) || String(b.set.completedAt).localeCompare(String(a.set.completedAt)) || b.set.id - a.set.id)) if (!baselines.has(item.set.exerciseKey)) baselines.set(item.set.exerciseKey, baselineFromEvidence(item));
  const readSets = (kind: string) => tagged.filter((item) => item.kind === kind).map((item) => setEntry(JSON.parse(item.payload))).sort((a, b) => a.id - b.id);
  const readActivities = (kind: string) => tagged.filter((item) => item.kind === kind).map((item) => activityEntry(JSON.parse(item.payload))).sort((a, b) => a.id - b.id);
  const block: TrainingBlock = {
    id: row.id, dayId: row.dayId, blockKey: row.blockKey, name: planned.name, kind: planned.kind, status: row.status as BlockStatus, category: planned.category,
    required: planned.required, estimatedMinutes: planned.estimatedMinutes, summary: planned.summary, ...(planned.setupNotes ? { setupNotes: planned.setupNotes } : {}),
    startedAt: row.startedAt, completedAt: row.completedAt, note: row.note, replacement: parseJson(row.replacement, null),
    sessionPrescription: snapshot, prescriptionRevision: row.prescriptionRevision,
    prescription: { activities: planned.activities.map((activity) => ({ ...activity, ...(activity.baseline ? { baseline: baselines.get(activity.key) ?? activity.baseline } : {}) })) }, actual: { sets: readSets("set"), activities: readActivities("activity") },
    previousPerformance: prior ? { ...JSON.parse(prior.payload), sets: readSets("previous_set"), activities: readActivities("previous_activity") } : null,
    daySlotId: daySlot?.slotId ?? row.blockKey,
    dayProvenance: daySlot?.provenance ?? { kind: "prescribed" },
    schedule: { role: resolved?.role ?? "movable_bundle", plannedDate: resolved?.plannedDate ?? found.date, scheduledDate: found.date, adjusted: Boolean(resolved && resolved.plannedDate !== found.date) },
    exerciseLibrary: library, exerciseMemory: assembleExerciseMemory(found.date, library, memoryEvidence),
  };
  return { block, date: found.date, program: programSummary(plan, found.date) };
}

// Table aliases below are source literals, never request input.
function sqliteSetJson(alias: string): string {
  return `json_object('id',${alias}.id,'blockId',${alias}.block_id,'exerciseKey',${alias}.exercise_key,'setNumber',${alias}.set_number,'loadMode',${alias}.load_mode,'loadValue',${alias}.load_value,'loadUnit',${alias}.load_unit,'bandLabel',${alias}.band_label,'reps',${alias}.reps,'leftReps',${alias}.left_reps,'rightReps',${alias}.right_reps,'rir',${alias}.rir,'restSeconds',${alias}.rest_seconds,'detailsJson',${alias}.details_json,'completedAt',${alias}.completed_at)`;
}
function sqliteActivityJson(alias: string): string {
  return `json_object('id',${alias}.id,'blockId',${alias}.block_id,'activityKey',${alias}.activity_key,'status',${alias}.status,'durationSeconds',${alias}.duration_seconds,'detailsJson',${alias}.details_json,'completedAt',${alias}.completed_at)`;
}

function bundleRows(db: TrainingDatabase, date: string, mapping: WeekMapping, plan: BlockOnePlan): BlockRow[] {
  const weekStart = weekStartForDate(plan, date);
  const origin = originForDate(weekStart, date, mapping, plan);
  const rotation = rotationForDay(plan, calendarDayName(origin.originDate));
  const concrete = rotation && !origin.lowerVariant
    ? { ...origin, lowerVariant: pinnedLowerVariant(plan, origin.originDate) ?? rotationVariantForDate(db, plan, origin.originDate) ?? undefined }
    : origin;
  const keys = new Set(bundleBlocks(concrete, plan).map((block) => block.key));
  return db.select({ block: blocks }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId)).where(eq(days.date, date)).all()
    .map((item) => item.block).filter((block) => keys.has(block.blockKey) || Boolean(rotation && rotation.keys.some((key) => keys.has(key)) && rotation.keys.includes(block.blockKey)));
}

function bundleIsPristine(db: TrainingDatabase, date: string, mapping: WeekMapping, plan: BlockOnePlan): boolean {
  return bundleRows(db, date, mapping, plan).every((block) => pristineBlock(db, block));
}

function removeMovableBundle(db: TrainingDatabase, date: string, mapping: WeekMapping, plan: BlockOnePlan): void {
  const rows = bundleRows(db, date, mapping, plan);
  if (!rows.every((block) => pristineBlock(db, block))) throw new Error("Training already started or recorded.");
  for (const block of rows) {
    const result = db.delete(blocks).where(eq(blocks.id, block.id)).run();
    if (result.changes !== 1) throw new Error("The week changed while saving.");
  }
}

function weekSchedule(
  db: TrainingDatabase,
  plan: BlockOnePlan,
  weekStart: string,
  state: ReturnType<typeof readMapping>,
  today: string,
): WeekScheduleResponse {
  assertProgramWeek(plan, weekStart);
  if (isQueuePlan(plan)) {
    const completions = queueCompletions(db, plan);
    const queueDays = Array.from({ length: 7 }, (_, offset) => addDays(weekStart, offset))
      .map((date) => queueWeekDay(plan, date, { today, storedKeys: storedKeysForDate(db, date), completions }));
    return { program: programSummary(plan, weekStart), weekStart, weekEnd: addDays(weekStart, 6), today, revision: state.revision, days: queueDays, undo: null };
  }
  const movable = new Set(movableDates(weekStart, plan));
  const editedDates = new Set(db.select({ date: days.date }).from(days)
    .where(and(gte(days.date, weekStart), lte(days.date, addDays(weekStart, 6)), sql`${days.workoutPrescriptionJson} is not null`))
    .all().map((row) => row.date));
  const foreign = datesOnAnotherPlan(db, plan, weekStart);
  const daysForWeek: WeekScheduleDay[] = Array.from({ length: 7 }, (_, offset) => addDays(weekStart, offset)).map((date) => {
    const isMovable = movable.has(date);
    const origin = isMovable ? originForDate(weekStart, date, state.mapping, plan) : null;
    const rotation = origin ? rotationForDay(plan, calendarDayName(origin.originDate)) : null;
    const pinnedLower = rotation ? persistedRotationVariantForDate(db, date, rotation.keys) : null;
    const concreteOrigin: BundleOrigin | null = origin && rotation
      ? { ...origin, lowerVariant: pinnedLower ?? origin.lowerVariant ?? pinnedLowerVariant(plan, origin.originDate) ?? rotationVariantForDate(db, plan, origin.originDate) ?? undefined }
      : origin;
    const bundle = concreteOrigin ? bundleBlocks(concreteOrigin, plan) : [];
    const main = bundle.find((block) => block.category === "main") ?? bundle[0];
    const anchored = dateBoundBlocks(date, plan, isMovable ? undefined : fixedDayVariant(db, plan, date));
    const pristine = isMovable ? bundleIsPristine(db, date, state.mapping, plan) : false;
    const unavailableReason: WeekScheduleDay["unavailableReason"] = date <= today
      ? "past_or_today"
      : !isMovable
        ? "fixed_day"
        : foreign.has(date)
          ? "other_plan"
          : editedDates.has(date)
            ? "day_edited"
            : !pristine
              ? "bundle_started"
              : null;
    const fixedMain = anchored.find((item) => item.block.category === "main")?.block;
    return {
      date,
      dayName: dayName(date),
      focus: main?.name ?? fixedMain?.name ?? "Training",
      movableBundle: concreteOrigin && main ? {
        originDate: concreteOrigin.originDate,
        originDayName: dayName(concreteOrigin.originDate),
        adjusted: concreteOrigin.originDate !== date,
        mainBlockKey: main.key,
        name: main.name,
        blocks: bundle.map((block) => ({ key: block.key, name: block.name, required: block.required })),
      } : null,
      anchoredBlocks: anchored.map((item) => ({ key: item.block.key, name: item.block.name, reason: anchoredReason(item.block.key) })),
      canSwap: unavailableReason === null,
      unavailableReason,
    };
  });
  let undo: WeekScheduleResponse["undo"] = null;
  if (state.previous) {
    const dates = mappingChangedDates(weekStart, state.mapping, state.previous, plan);
    const past = dates.some((date) => date <= today);
    const edited = dates.some((date) => editedDates.has(date));
    const otherPlan = dates.some((date) => foreign.has(date));
    const recorded = dates.some((date) => !bundleIsPristine(db, date, state.mapping, plan));
    undo = {
      dates,
      canUndo: !past && !edited && !otherPlan && !recorded,
      unavailableReason: past ? "past_or_today" : edited ? "day_edited" : otherPlan ? "other_plan" : recorded ? "bundle_started" : null,
    };
  }
  return {
    program: programSummary(plan, weekStart),
    weekStart,
    weekEnd: addDays(weekStart, 6),
    today,
    revision: state.revision,
    days: daysForWeek,
    undo,
  };
}

/**
 * Dates in the week that follow a plan other than `plan`: a stored day keeps
 * the plan it was stored under, and a date with no stored day follows the
 * active plan. Such a date cannot be changed by a swap under `plan`.
 */
function datesOnAnotherPlan(db: TrainingDatabase, plan: BlockOnePlan, weekStart: string): Set<string> {
  const activeId = db.select({ id: programs.id }).from(programs).where(eq(programs.active, true)).get()?.id;
  const stored = new Map(db.select({ date: days.date, programId: days.programId }).from(days)
    .where(and(gte(days.date, weekStart), lte(days.date, addDays(weekStart, 6)))).all().map((row) => [row.date, row.programId]));
  return new Set(Array.from({ length: 7 }, (_, offset) => addDays(weekStart, offset)).filter((date) => (stored.get(date) ?? activeId) !== plan.id));
}

/** The rotation variant a fixed day shows, in the order Today resolves it: stored workout, pin, then rotation position. */
function fixedDayVariant(db: TrainingDatabase, plan: BlockOnePlan, date: string): string | null {
  const rotation = rotationForDay(plan, calendarDayName(date));
  if (!rotation) return null;
  const stored = db.select({ key: blocks.blockKey }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(eq(days.date, date), inArray(blocks.blockKey, rotation.keys))).orderBy(asc(blocks.id)).limit(1).get();
  return stored?.key ?? pinnedLowerVariant(plan, date) ?? rotationVariantForDate(db, plan, date);
}

function persistedRotationVariantForDate(db: TrainingDatabase, date: string, keys: string[]): string | null {
  const row = db.select({ key: blocks.blockKey }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(eq(days.date, date), inArray(blocks.blockKey, keys),
      sql`(${blocks.sessionPrescriptionJson} is not null or ${blocks.status}<>'not_started' or ${blocks.startedAt} is not null or ${blocks.completedAt} is not null or ${blocks.replacement} is not null or trim(coalesce(${blocks.note},''))<>'' or exists(select 1 from sets s where s.block_id=${blocks.id}) or exists(select 1 from activities a where a.block_id=${blocks.id}))`))
    .orderBy(asc(blocks.id)).limit(1).get();
  return row?.key ?? null;
}

/** Today in the active plan's time zone; the default for operations that are not given a date. */
function defaultToday(suppliedDb?: TrainingDatabase): string {
  const row = readyDb(suppliedDb).select({ planJson: programs.planJson }).from(programs).where(eq(programs.active, true)).get();
  return planToday(row ? parseJson<BlockOnePlan>(row.planJson, blockOnePlan) : null);
}

/** Read-only: the active plan's time zone, or Chicago when there is no plan or it names none. Pages pass it to the browser. */
export function getPlanTimeZone(suppliedDb?: TrainingDatabase): string {
  const row = readyDb(suppliedDb).select({ planJson: programs.planJson }).from(programs).where(eq(programs.active, true)).get();
  return (row ? parseJson<BlockOnePlan>(row.planJson, blockOnePlan).timezone : undefined) || DEFAULT_TIME_ZONE;
}

/** Read-only: today's date for the active plan, for MCP tools given no date. */
export function getTodayDate(suppliedDb?: TrainingDatabase): string {
  // The real clock, not the TRAINING_LOG_TEST_TODAY pin: this is the date a person's device shows.
  return planToday({ timezone: getPlanTimeZone(suppliedDb) }, new Date());
}

export function getWeekSchedule(weekStart: string, suppliedDb?: TrainingDatabase, today = defaultToday(suppliedDb)): WeekScheduleResponse {
  const db = readyDb(suppliedDb);
  const plan = activePlan(db);
  assertDate(today);
  assertProgramWeek(plan, weekStart);
  return weekSchedule(db, plan, weekStart, readMapping(db, plan, weekStart), today);
}

export function adjustWeek(
  input: WeekAdjustmentInput,
  suppliedDb?: TrainingDatabase,
  today = defaultToday(suppliedDb),
): WeekAdjustmentResponse {
  const db = readyDb(suppliedDb);
  assertDate(today);
  let changedDates: [string, string] | null = null;
  db.$client.transaction(() => {
    const plan = activePlan(db);
    if (isQueuePlan(plan)) throw new Error(QUEUE_PLAN_SWAP);
    assertProgramWeek(plan, input.weekStart);
    db.insert(weekAdjustments).values({
      programId: plan.id,
      weekStart: input.weekStart,
      mappingJson: "{}",
      revision: 0,
      updatedAt: new Date().toISOString(),
    }).onConflictDoNothing().run();
    const state = readMapping(db, plan, input.weekStart);
    if (state.revision !== input.expectedRevision) throw new StaleWeekError();

    let next: WeekMapping;
    let previous: WeekMapping | null;
    if (input.action === "swap") {
      assertDate(input.fromDate);
      assertDate(input.toDate);
      if (input.fromDate === input.toDate) throw new Error("Choose two different dates to swap.");
      if (weekStartForDate(plan, input.fromDate) !== input.weekStart || weekStartForDate(plan, input.toDate) !== input.weekStart) {
        throw new Error("Both dates must be in the selected program week.");
      }
      if (input.fromDate <= today || input.toDate <= today) throw new Error("Only future training can be swapped.");
      const allowed = new Set(movableDates(input.weekStart, plan));
      if (!allowed.has(input.fromDate) || !allowed.has(input.toDate)) throw new Error("That day is fixed and cannot be swapped.");
      const foreign = datesOnAnotherPlan(db, plan, input.weekStart);
      if (foreign.has(input.fromDate) || foreign.has(input.toDate)) throw new Error(OTHER_PLAN_SWAP);
      const edited = db.select({ date: days.date }).from(days).where(and(inArray(days.date, [input.fromDate, input.toDate]), sql`${days.workoutPrescriptionJson} is not null`)).all();
      if (edited.length) throw new Error("One of these days has a one-day workout edit. Restore it before adjusting the week.");
      if (!bundleIsPristine(db, input.fromDate, state.mapping, plan) || !bundleIsPristine(db, input.toDate, state.mapping, plan)) {
        throw new Error("One of these days is no longer available. Choose again.");
      }
      const expanded = expandedMapping(input.weekStart, state.mapping, plan);
      for (const date of [input.fromDate, input.toDate]) {
        const origin = expanded[date];
        if (rotationForDay(plan, calendarDayName(origin.originDate)) && !origin.lowerVariant) {
          expanded[date] = { ...origin, lowerVariant: pinnedLowerVariant(plan, origin.originDate) ?? rotationVariantForDate(db, plan, origin.originDate) ?? undefined };
        }
      }
      previous = compactMapping(input.weekStart, expanded, plan);
      [expanded[input.fromDate], expanded[input.toDate]] = [expanded[input.toDate], expanded[input.fromDate]];
      next = compactMapping(input.weekStart, expanded, plan);
      changedDates = [input.fromDate, input.toDate];
    } else {
      if (!state.previous) throw new Error("There is no swap available to undo.");
      changedDates = mappingChangedDates(input.weekStart, state.mapping, state.previous, plan);
      if (changedDates.some((date) => date <= today)) throw new Error("Undo is no longer available because a date has passed.");
      const foreign = datesOnAnotherPlan(db, plan, input.weekStart);
      if (changedDates.some((date) => foreign.has(date))) throw new Error(OTHER_PLAN_UNDO);
      const edited = db.select({ date: days.date }).from(days).where(and(inArray(days.date, changedDates), sql`${days.workoutPrescriptionJson} is not null`)).all();
      if (edited.length) throw new Error("Undo is no longer available because a date has a one-day workout edit.");
      if (changedDates.some((date) => !bundleIsPristine(db, date, state.mapping, plan))) {
        throw new Error("Undo is no longer available because training started or was recorded.");
      }
      next = state.previous;
      previous = null;
    }

    for (const date of changedDates) removeMovableBundle(db, date, state.mapping, plan);
    const updated = db.update(weekAdjustments).set({
      mappingJson: JSON.stringify(next),
      previousMappingJson: previous ? JSON.stringify(previous) : null,
      revision: state.revision + 1,
      updatedAt: new Date().toISOString(),
    }).where(and(
      eq(weekAdjustments.programId, plan.id),
      eq(weekAdjustments.weekStart, input.weekStart),
      eq(weekAdjustments.revision, state.revision),
    )).run();
    if (updated.changes !== 1) throw new StaleWeekError();
    for (const date of changedDates) reconcileDay(db, plan, date, next);
  }).immediate();
  if (!changedDates) throw new Error("Week adjustment failed.");
  return { schedule: getWeekSchedule(input.weekStart, db, today), changedDates };
}

export function mutateDayWorkouts(
  date: string,
  input: DayWorkoutMutationInput,
  suppliedDb?: TrainingDatabase,
  today = defaultToday(suppliedDb),
): TodayResponse {
  const db = readyDb(suppliedDb);
  assertDate(date);
  assertDate(today);
  if (date < today) throw new Error("Past dates cannot be changed.");

  db.$client.transaction(() => {
    const plan = planForDate(db, date);
    const offset = daysBetween(plan.startsOn, date);
    if (offset < 0) throw new BeforeProgramStartError();
    const dayId = `day_${date}`;
    db.insert(days).values({ id: dayId, date, programId: plan.id }).onConflictDoNothing().run();
    const row = db.select().from(days).where(eq(days.id, dayId)).get();
    if (!row) throw new Error("Day could not be saved.");
    if (row.workoutPrescriptionRevision !== input.expectedRevision) throw new StaleDayError();

    const current = parseDayWorkoutPrescription(row.workoutPrescriptionJson)
      ?? createDayWorkoutPrescription(plan, date, resolvedPlan(db, plan, date));
    const existingRows = new Map(db.select().from(blocks).where(eq(blocks.dayId, dayId)).all().map((block) => [block.blockKey, block]));
    const next = applyDayWorkoutOperation(current, input.operation, programWorkoutLibrary(plan), {
      changedAt: new Date().toISOString(),
      ...(input.operation.type === "add" ? { addedSlotId: `added:${randomUUID()}` } : {}),
      isPristine: (slot) => {
        const block = existingRows.get(slot.effective.key);
        return !block || pristineBlock(db, block);
      },
    });

    const currentKeys = new Set(current.slots.map((slot) => slot.effective.key));
    const nextKeys = new Set(next.slots.map((slot) => slot.effective.key));
    for (const key of currentKeys) {
      if (nextKeys.has(key)) continue;
      const existing = existingRows.get(key);
      if (!existing) continue;
      if (!pristineBlock(db, existing)) throw new Error("This workout has started and can no longer be changed.");
      const deleted = db.delete(blocks).where(eq(blocks.id, existing.id)).run();
      if (deleted.changes !== 1) throw new StaleDayError();
    }
    // A queue workout chosen for the date lives in the edit until it is started; a stored row would outlast a restore.
    const queued = new Set(queueKeys(plan));
    for (const key of nextKeys) {
      if (currentKeys.has(key) || existingRows.has(key) || queued.has(key)) continue;
      db.insert(blocks).values({ id: virtualBlockId(date, key), dayId, blockKey: key, status: "not_started" }).run();
    }

    const updated = db.update(days).set({
      workoutPrescriptionJson: next.slots.some((slot) => slot.provenance.kind !== "prescribed") ? JSON.stringify(next) : null,
      workoutPrescriptionRevision: row.workoutPrescriptionRevision + 1,
    }).where(and(eq(days.id, dayId), eq(days.workoutPrescriptionRevision, input.expectedRevision))).run();
    if (updated.changes !== 1) throw new StaleDayError();
  }).immediate();

  return getToday(date, db);
}

function materializeBlockForMutation(db: TrainingDatabase, blockId: string): { block: BlockRow; date: string } {
  const existing = db.select({ block: blocks, date: days.date })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(eq(blocks.id, blockId))
    .get();
  if (existing) return existing;
  const reference = virtualBlockReference(blockId);
  if (!reference) throw new Error("Block not found.");
  const plan = planForDate(db, reference.date);
  const offset = daysBetween(plan.startsOn, reference.date);
  if (offset < 0) throw new Error("Block not found.");
  const day = db.select().from(days).where(eq(days.date, reference.date)).get();
  if (day?.workoutPrescriptionJson) {
    findPlanBlock(db, plan, reference.date, reference.blockKey);
    db.insert(blocks).values({ id: blockId, dayId: day.id, blockKey: reference.blockKey, status: "not_started" }).onConflictDoNothing().run();
  } else {
    const resolved = resolvedPlan(db, plan, reference.date);
    if (!resolved.some((item) => item.block.key === reference.blockKey)) throw new Error("Block not found.");
    ensureDayInside(db, reference.date, reference.blockKey);
  }
  const materialized = db.select({ block: blocks, date: days.date })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(eq(blocks.id, blockId))
    .get();
  if (!materialized) throw new Error("Block not found.");
  return materialized;
}

export function mutateBlock(blockId: string, input: BlockMutationInput, suppliedDb?: TrainingDatabase): TodayResponse {
  const db = readyDb(suppliedDb);
  const date = db.$client.transaction(() => {
    const found = materializeBlockForMutation(db, blockId);
    const snapshot = freezeBlock(db, found.block, found.date);
    const completionSets = input.action === "complete" && snapshot.slots.some((slot) => slot.countsTowardCompletion && slot.provenance.kind === "replacement")
      ? db.select().from(sets).where(eq(sets.blockId, blockId)).all().map(setEntry) : [];
    if (input.action === "replace" && !input.replacement?.activityType) throw new Error("A replacement activity type is required.");
    const now = new Date().toISOString();
    const status: BlockStatus = input.action === "complete" && !requiredSessionChangesComplete(snapshot, completionSets) ? "partial" : input.action === "start"
      ? "in_progress"
      : input.action === "complete"
        ? "complete"
        : input.action === "skip"
          ? "skipped"
          : input.action === "replace"
            ? "replaced"
            : "partial";
    const updated = db.update(blocks)
      .set({
        status,
        note: input.note ?? found.block.note,
        replacement: input.action === "replace" ? JSON.stringify(input.replacement) : found.block.replacement,
        startedAt: input.action === "start" ? found.block.startedAt ?? now : found.block.startedAt,
        completedAt: terminalStatuses.has(status) ? now : null,
      })
      .where(eq(blocks.id, blockId))
      .run();
    if (updated.changes !== 1) throw new Error("Block not found.");
    return found.date;
  }).immediate();
  return getToday(date, db);
}

function freezeBlock(db: TrainingDatabase, row: BlockRow, date: string): SessionPrescriptionSnapshot {
  const existing = parseSessionPrescription(row.sessionPrescriptionJson);
  if (existing) return existing;
  const plan = planForDate(db, date);
  const snapshot = createSessionPrescription(plan, findPlanBlock(db, plan, date, row.blockKey).block);
  db.update(blocks).set({ sessionPrescriptionJson: JSON.stringify(snapshot) }).where(eq(blocks.id, row.id)).run();
  return snapshot;
}

export function writeSet(input: SetWriteInput, suppliedDb?: TrainingDatabase): SetWriteResponse {
  const db = readyDb(suppliedDb);
  const saved = db.$client.transaction(() => {
  const existing = input.id ? db.select().from(sets).where(eq(sets.id, input.id)).get() : undefined;
  if (input.id && !existing) throw new Error("Set not found.");
  const blockId = input.blockId ?? existing?.blockId;
  const exerciseKey = input.exerciseKey ?? existing?.exerciseKey;
  const setNumber = input.setNumber ?? existing?.setNumber;
  const loadMode = input.loadMode ?? existing?.loadMode as SetEntry["loadMode"] | undefined;
  if (!blockId || !exerciseKey || !setNumber || !loadMode) throw new Error("New sets require blockId, exerciseKey, setNumber, and loadMode.");
  const found = materializeBlockForMutation(db, blockId);
  const snapshot = freezeBlock(db, found.block, found.date);
  if (input.blockId && existing && existing.blockId !== input.blockId) throw new Error("Set not found in this block.");
  if (existing && (exerciseKey !== existing.exerciseKey || setNumber !== existing.setNumber)) throw new PrescriptionValidationError("Recorded set identity cannot be changed.");
  const prescription = snapshotActivity(snapshot, exerciseKey, Boolean(input.id));
  if (!prescription || !["exercise", "skill"].includes(prescription.type)) throw new Error("Exercise is not prescribed in this block.");
  if (input.loadUnit && !["lb", "kg"].includes(input.loadUnit)) throw new Error("Load unit must be lb or kg.");
  const completedAt = input.completed === true ? new Date().toISOString() : input.completed === false ? null : undefined;
  const previousDetails = parseJson<Record<string, JsonValue>>(existing?.detailsJson ?? null, {});
  const mergedDetails = { ...previousDetails, ...input.details };
  if (input.id && ["loadMode", "loadValue", "loadUnit", "bandLabel", "reps", "leftReps", "rightReps", "rir"].some((key) => key in input) && previousDetails.restTimer) mergedDetails.restTimer = previousDetails.restTimer;
  const values = {
    blockId,
    exerciseKey,
    setNumber,
    loadMode,
    loadValue: input.loadValue !== undefined ? input.loadValue : existing?.loadValue ?? null,
    loadUnit: input.loadUnit !== undefined ? input.loadUnit : existing?.loadUnit ?? null,
    bandLabel: input.bandLabel !== undefined ? input.bandLabel : existing?.bandLabel ?? null,
    reps: input.reps !== undefined ? input.reps : existing?.reps ?? null,
    leftReps: input.leftReps !== undefined ? input.leftReps : existing?.leftReps ?? null,
    rightReps: input.rightReps !== undefined ? input.rightReps : existing?.rightReps ?? null,
    rir: input.rir !== undefined ? input.rir : existing?.rir ?? null,
    restSeconds: input.restSeconds !== undefined ? input.restSeconds : existing?.restSeconds ?? null,
    detailsJson: JSON.stringify(mergedDetails),
    ...(completedAt !== undefined ? { completedAt } : {}),
  };
  if (!input.id || input.completed === true) {
    if (["external_weight", "added_weight", "machine_assistance"].includes(loadMode) && (values.loadValue == null || !values.loadUnit)) {
      throw new Error("Numerical load modes require a load value and unit.");
    }
    if (loadMode === "named_band_assistance" && !values.bandLabel?.trim()) {
      throw new Error("Named band assistance requires a nonblank band label.");
    }
  }
  let row: SetRow | undefined;
  if (input.id) {
    db.update(sets).set(values).where(eq(sets.id, input.id)).run();
    row = db.select().from(sets).where(eq(sets.id, input.id)).get();
  } else {
    db.insert(sets).values(values).onConflictDoUpdate({ target: [sets.blockId, sets.exerciseKey, sets.setNumber], set: values }).run();
    row = db.select().from(sets).where(and(eq(sets.blockId, blockId), eq(sets.exerciseKey, exerciseKey), eq(sets.setNumber, setNumber))).get();
  }
  if (!row) throw new Error("Set could not be saved.");
    return { row, prescribedRestSeconds: prescription.restSeconds ?? null, blockId };
  }).immediate();
  return { set: setEntry(saved.row), prescribedRestSeconds: saved.prescribedRestSeconds };
}

export function writeActivity(input: ActivityWriteInput, suppliedDb?: TrainingDatabase): ActivityWriteResponse {
  const db = readyDb(suppliedDb);
  const saved = db.$client.transaction(() => {
  const found = materializeBlockForMutation(db, input.blockId);
  const snapshot = freezeBlock(db, found.block, found.date);
  if (!snapshotActivity(snapshot, input.activityKey, Boolean(input.id))) throw new Error("Activity is not prescribed in this block.");
  const completedAt = input.completed === true || input.status === "complete" ? new Date().toISOString() : input.completed === false ? null : undefined;
  const values = {
    blockId: input.blockId,
    activityKey: input.activityKey,
    status: input.status,
    durationSeconds: input.durationSeconds ?? null,
    detailsJson: JSON.stringify(input.details ?? {}),
    ...(completedAt !== undefined ? { completedAt } : {}),
  };
  let row: ActivityRow | undefined;
  if (input.id) {
    const existing = db.select().from(activities).where(eq(activities.id, input.id)).get();
    if (!existing || existing.blockId !== input.blockId) throw new Error("Activity not found in this block.");
    if (existing.activityKey !== input.activityKey) throw new PrescriptionValidationError("Recorded activity identity cannot be changed.");
    if (input.durationSeconds === undefined) values.durationSeconds = existing.durationSeconds;
    if (input.details === undefined) values.detailsJson = existing.detailsJson;
    db.update(activities).set(values).where(eq(activities.id, input.id)).run();
    row = db.select().from(activities).where(eq(activities.id, input.id)).get();
  } else {
    db.insert(activities).values(values).onConflictDoUpdate({ target: [activities.blockId, activities.activityKey], set: values }).run();
    row = db.select().from(activities).where(and(eq(activities.blockId, input.blockId), eq(activities.activityKey, input.activityKey))).get();
  }
  if (!row) throw new Error("Activity could not be saved.");
    return row;
  }).immediate();
  return { activity: activityEntry(saved) };
}

export function modifyPrescription(blockId: string, input: SessionPrescriptionInput, suppliedDb?: TrainingDatabase): SessionPrescriptionResponse {
  const db = readyDb(suppliedDb);
  return db.$client.transaction(() => {
    const found = materializeBlockForMutation(db, blockId);
    if (found.block.status !== "in_progress") throw new PrescriptionValidationError("Only an in-progress workout can be changed.");
    if (found.block.prescriptionRevision !== input.expectedRevision) throw new WorkoutConflictError();
    const snapshot = freezeBlock(db, found.block, found.date);
    const actual = { sets: db.select().from(sets).where(eq(sets.blockId, blockId)).all().map(setEntry), activities: db.select().from(activities).where(eq(activities.blockId, blockId)).all().map(activityEntry) };
    const next = applySessionOperation(snapshot, input, programExerciseLibrary(planForDate(db, found.date)), actual);
    const revision = found.block.prescriptionRevision + 1;
    const updated = db.update(blocks).set({ sessionPrescriptionJson: JSON.stringify(next), prescriptionRevision: revision }).where(and(eq(blocks.id, blockId), eq(blocks.prescriptionRevision, input.expectedRevision))).run();
    if (updated.changes !== 1) throw new WorkoutConflictError();
    return { prescription: next, prescriptionRevision: revision };
  }).immediate();
}

function historyDay(db: TrainingDatabase, date: string): HistoryDay {
  const plan = planForDate(db, date);
  return { date, dayName: dayName(date), programWeek: programSummary(plan, date).weekNumber, blocks: projectedBlocksForDate(db, plan, date) };
}

function dayHasEvidence(db: TrainingDatabase, dayId: string, note: string | null): boolean {
  if (note?.trim()) return true;
  const dayBlocks = db.select().from(blocks).where(eq(blocks.dayId, dayId)).all();
  return dayBlocks.some((block) => {
    if (block.status !== "not_started" || block.startedAt || block.completedAt || block.replacement || block.note?.trim()) return true;
    if (db.select({ id: sets.id }).from(sets).where(eq(sets.blockId, block.id)).limit(1).get()) return true;
    return Boolean(db.select({ id: activities.id }).from(activities).where(eq(activities.blockId, block.id)).limit(1).get());
  });
}

export function getHistory(options: { limit?: number; offset?: number; date?: string } = {}, suppliedDb?: TrainingDatabase): HistoryResponse {
  const db = readyDb(suppliedDb);
  if (options.date) {
    assertDate(options.date);
    return { days: db.select().from(days).where(eq(days.date, options.date)).get() ? [historyDay(db, options.date)] : [], nextOffset: null };
  }
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const rows = db
    .select({ id: days.id, date: days.date, note: days.note })
    .from(days)
    .orderBy(desc(days.date))
    .all()
    .filter((row) => dayHasEvidence(db, row.id, row.note));
  return {
    days: rows.slice(offset, offset + limit).map((row) => historyDay(db, row.date)),
    nextOffset: rows.length > offset + limit ? offset + limit : null,
  };
}

export function getWeeklyReport(from: string, to: string, suppliedDb?: TrainingDatabase): WeeklyReportResponse {
  const db = readyDb(suppliedDb);
  assertDate(from);
  assertDate(to);
  const count = daysBetween(from, to);
  if (count < 0 || count > 13) throw new Error("Weekly report range must be 1 to 14 days.");
  const storedDates = new Set(db.select({ date: days.date }).from(days).where(and(gte(days.date, from), lte(days.date, to))).all().map((row) => row.date));
  const activeRow = db.select().from(programs).where(eq(programs.active, true)).get();
  const plan = activeRow ? parseJson<BlockOnePlan>(activeRow.planJson, blockOnePlan) : planForDate(db, [...storedDates][0] ?? from);
  const requestedDates = Array.from({ length: count + 1 }, (_, index) => addDays(from, index));
  const sessions = requestedDates
    .filter((date) => storedDates.has(date) || Boolean(activeRow && date >= plan.startsOn))
    .map((date) => historyDay(db, date))
    .map((session) => {
      const sessionPlan = planForDate(db, session.date);
      return { ...session, blocks: session.blocks.filter((block) => !isOpenQueuePreview(sessionPlan, session.date, planToday(sessionPlan), block)) };
    });
  const summary: WeeklyReportResponse["requiredSummary"] = { not_started: 0, in_progress: 0, complete: 0, partial: 0, skipped: 0, replaced: 0, total: 0 };
  const missingCalibrationFields: WeeklyReportResponse["missingCalibrationFields"] = [];
  const symptomNotes: WeeklyReportResponse["symptomNotes"] = [];
  for (const session of sessions) {
    for (const block of session.blocks) {
      if (block.required) {
        summary[block.status] += 1;
        summary.total += 1;
      }
      for (const entry of block.actual.sets.filter((item) => item.completedAt)) {
        const prescribed = block.prescription.activities.find((item) => item.key === entry.exerciseKey);
        const missing: string[] = [];
        if (prescribed?.rir && entry.rir == null) missing.push("rir");
        if (entry.restSeconds == null) missing.push("restSeconds");
        if (["added_weight", "external_weight", "machine_assistance"].includes(entry.loadMode) && entry.loadValue == null) missing.push("loadValue");
        if (entry.loadMode === "named_band_assistance" && !entry.bandLabel) missing.push("bandLabel");
        if (missing.length) missingCalibrationFields.push({ date: session.date, blockId: block.id, exerciseKey: entry.exerciseKey, setNumber: entry.setNumber, fields: missing });
      }
      for (const entry of block.actual.activities) {
        const prescribed = block.prescription.activities.find((item) => item.key === entry.activityKey);
        if (prescribed?.type !== "check_in") continue;
        symptomNotes.push({
          date: session.date,
          timing: String(entry.details.timing ?? prescribed.details?.timing ?? entry.activityKey),
          severity: typeof entry.details.severity === "number" ? entry.details.severity : null,
          note: typeof entry.details.note === "string" ? entry.details.note : null,
        });
      }
    }
  }
  return {
    range: { from, to },
    program: programSummary(sessions[0] ? planForDate(db, sessions[0].date) : plan, sessions[0]?.date ?? (to < plan.startsOn ? plan.startsOn : to)),
    requiredSummary: summary,
    sessions,
    missingCalibrationFields,
    symptomNotes,
  };
}

/**
 * Saves a plan and makes it the active one. Days from the release cut-off on
 * (the later of the plan's start and today) that hold no recorded work, note
 * or one-day edit are released so they follow the new plan; every other
 * stored day keeps the plan it was trained under.
 */
export function publishProgram(input: unknown, suppliedDb?: TrainingDatabase, suppliedToday?: string): ReturnType<typeof getProgram> {
  const plan = validatePlan(input, { today: suppliedToday });
  const planJson = JSON.stringify(plan);
  const db = readyDb(suppliedDb);
  db.$client.transaction(() => {
    const previous = db.select({ planJson: programs.planJson }).from(programs).where(eq(programs.active, true)).get();
    const cutoff = suppliedToday ? [plan.startsOn, suppliedToday].sort().at(-1)! : releaseCutoff(plan, previous ? parseJson<BlockOnePlan>(previous.planJson, blockOnePlan) : null);
    const existing = db.select().from(programs).where(eq(programs.id, plan.id)).get();
    if (existing && !isDeepStrictEqual(JSON.parse(existing.planJson), JSON.parse(planJson))) throw new PlanConflictError(plan.id);
    if (!existing) db.insert(programs).values({ id: plan.id, name: plan.name, version: plan.version, startsOn: plan.startsOn, planJson, active: false }).run();

    const releasable = db.$client.prepare(`
      select d.id from days d
      where d.date >= ? and d.program_id <> ? and d.note is null
        and d.workout_prescription_json is null and d.workout_prescription_revision = 0
        and not exists (
          select 1 from blocks b where b.day_id = d.id and (
            b.status <> 'not_started' or b.replacement is not null or b.started_at is not null
            or b.completed_at is not null or b.note is not null or b.session_prescription_json is not null
            or b.prescription_revision <> 0
            or exists (select 1 from sets s where s.block_id = b.id)
            or exists (select 1 from activities a where a.block_id = b.id)
          )
        )
    `).all(cutoff, plan.id) as Array<{ id: string }>;
    for (const day of releasable) {
      db.delete(blocks).where(eq(blocks.dayId, day.id)).run();
      db.delete(days).where(eq(days.id, day.id)).run();
    }

    db.update(programs).set({ active: false }).where(ne(programs.id, plan.id)).run();
    db.update(programs).set({ active: true }).where(eq(programs.id, plan.id)).run();
  }).immediate();
  return getProgram(db);
}

export function getProgram(suppliedDb?: TrainingDatabase): { program: BlockOnePlan; lowerVariants: PlanBlock[]; rotations: Array<{ day: string; variants: PlanBlock[] }> } {
  const program = activePlan(readyDb(suppliedDb));
  const rotations = planRotations(program).map((rotation) => ({ day: rotation.day, variants: rotation.variants }));
  return { program, lowerVariants: rotations.flatMap((rotation) => rotation.variants), rotations };
}

export function getExport(suppliedDb?: TrainingDatabase) {
  const db = readyDb(suppliedDb);
  const exportedPlans = new Map(db.select().from(programs).all().map((row) => [row.id, parseJson<BlockOnePlan>(row.planJson, blockOnePlan)]));
  return {
    exportedAt: new Date().toISOString(),
    programs: db.select().from(programs).all().map((row) => ({ ...row, plan: parseJson(row.planJson, {}), planJson: undefined })),
    days: db.select().from(days).orderBy(asc(days.date)).all().map((day) => ({
      ...day,
      workoutPrescription: parseDayWorkoutPrescription(day.workoutPrescriptionJson),
      workoutPrescriptionJson: undefined,
      blocks: db.select().from(blocks).where(eq(blocks.dayId, day.id)).all().map((block) => ({
        ...block,
        schedule: hydrateBlock(db, planForDate(db, day.date), day.date, block).schedule,
        sessionPrescription: parseSessionPrescription(block.sessionPrescriptionJson),
        replacement: parseJson(block.replacement, null),
        sets: db.select().from(sets).where(eq(sets.blockId, block.id)).orderBy(asc(sets.id)).all().map(setEntry),
        activities: db.select().from(activities).where(eq(activities.blockId, block.id)).orderBy(asc(activities.id)).all().map(activityEntry),
      })),
    })),
    weekAdjustments: db.select().from(weekAdjustments).orderBy(asc(weekAdjustments.weekStart)).all().map((row) => ({
      ...row,
      mapping: parseWeekMapping(parseJson(row.mappingJson, null), row.weekStart, exportedPlans.get(row.programId)),
      previousMapping: row.previousMappingJson ? parseWeekMapping(parseJson(row.previousMappingJson, null), row.weekStart, exportedPlans.get(row.programId)) : null,
      mappingJson: undefined,
      previousMappingJson: undefined,
    })),
  };
}

export function existingDates(from: string, to: string, suppliedDb?: TrainingDatabase): string[] {
  const db = readyDb(suppliedDb);
  return db.select({ date: days.date }).from(days).where(and(gte(days.date, from), lte(days.date, to))).orderBy(asc(days.date)).all().map((row) => row.date);
}
