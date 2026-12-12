/** Direct Postgres implementation for hosted deployments. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Sql } from "postgres";

import { blockOnePlan, type BlockOnePlan, type PlanBlock } from "@/data/block-1";
import type { ActivityEntry, ActivityWriteInput, ActivityWriteResponse, BlockMutationInput, BlockStatus, DayWorkoutMutationInput, DayWorkoutPrescription, DayWorkoutProvenance, ExerciseBaseline, HistoryDay, HistoryResponse, ProgramSummary, SetEntry, SetWriteInput, SetWriteResponse, TodayResponse, TrainingBlock, WeekAdjustmentInput, WeekAdjustmentResponse, WeekScheduleDay, WeekScheduleResponse, WeeklyReportResponse } from "@/lib/contracts";
import { BeforeProgramStartError, NoActiveProgramError, PlanConflictError, StaleDayError, StaleWeekError } from "@/lib/server/api";
import { validatePlan } from "@/lib/server/plan-validation";
import { createProductionDatabase, type ProductionQuerySql, type ProductionRootSql } from "@/lib/server/production-database";
import { applyDayWorkoutOperation, createDayWorkoutPrescription, dayEditKeys, parseDayWorkoutPrescription, programWorkoutLibrary, resolvedDaySlots } from "./day-prescription";
import { applySessionOperation, createSessionPrescription, parseSessionPrescription, programExerciseLibrary, requiredSessionChangesComplete, snapshotActivity, WorkoutConflictError, PrescriptionValidationError } from "./session-prescription";
import { assembleExerciseMemory } from "./exercise-memory";
import type { SessionPrescriptionInput, SessionPrescriptionResponse, SessionPrescriptionSnapshot } from "@/lib/contracts";
import { allMovableKeys, anchoredReason, isOpenQueuePreview, isQueuePlan, planRotations, preserveLowerIdentity, QUEUE_PLAN_SWAP, queueKeys, queueWeekDay, releaseCutoff, rotationForDay, rotationKeys, rotationVariantBefore, type QueueDay, type RotationCompletion } from "@/lib/week-schedule";
import { addCalendarDays, assertIsoDate, assertProgramWeek, bundleBlocks, calendarDayName, calendarDaysBetween, compactMapping, dateBoundBlocks, DEFAULT_TIME_ZONE, expandedMapping, mappingChangedDates, movableDates, originForDate, parseWeekMapping, pinnedLowerVariant, planToday, resolvedBlocksForDate, weekStartForDate, type BundleOrigin, type ResolvedPlanBlock, type WeekMapping } from "@/lib/week-schedule";

type Row = Record<string, any>;
type QuerySql = ProductionQuerySql;
export type ProductionQueryLabel = "block-context" | "exercise-memory" | "program-seed" | "program" | "week-state" | "lower-variant" | "day-write" | "week-block-state" | "current-evidence" | "prior-evidence" | "bulk-state" | "bulk-prior-evidence" | "mutation" | "history" | "export";
export interface ProductionRepositoryOptions { sql?: Sql | ProductionRootSql; onQuery?: (label: ProductionQueryLabel) => void }
type Context = { userId: string; sql: QuerySql; root: ProductionRootSql; injected: boolean; onQuery?: (label: ProductionQueryLabel) => void };
type TaggedEvidenceRow = { row_kind: "set" | "activity" | "previous_block" | "previous_set" | "previous_activity" | "baseline"; group_key: string; payload: Row };
type BulkStateRow = { row_kind: "program" | "day" | "block" | "week" | "lower" | "week_day"; group_key: string; payload: Row };
type BulkPriorEvidenceRow = TaggedEvidenceRow & { target_date: string };
type WeekBlockState = Row & { date: string; has_sets: boolean; has_activities: boolean };
type WeekState = { mapping: WeekMapping; previous: WeekMapping | null; revision: number };
type ResolvedDayPlanBlock = ResolvedPlanBlock & { daySlotId: string; dayProvenance: DayWorkoutProvenance };
type BulkProjection = {
  plan: BlockOnePlan | null;
  plans: Map<string, BlockOnePlan>;
  days: Map<string, Row>;
  blocksByDate: Map<string, Row[]>;
  weekStates: Map<string, WeekState>;
  completions: RotationCompletion[];
  /** Plan id of every stored day in the weeks of the requested dates. */
  dayPrograms: Map<string, string>;
  /** One-day edit of every stored day in the weeks of the requested dates that has one. */
  dayEdits: Map<string, unknown>;
};
/** What a queue plan's week needs besides the week's blocks: completions and each day's one-day edit. */
type QueueWeekState = { completions: readonly RotationCompletion[]; dayEdits: ReadonlyMap<string, unknown> };
/** Resolves the variant a rotation is on for an origin date; null when that weekday has no rotation. */
type VariantResolver = (originDate: string) => string | null;

const terminal = new Set<BlockStatus>(["complete", "partial", "skipped", "replaced"]);
const OTHER_PLAN_SWAP = "That day follows a different plan and cannot be swapped.";
const OTHER_PLAN_UNDO = "Undo is no longer available because a date follows a different plan.";
const globalForDb = globalThis as typeof globalThis & { trainingPostgres?: ProductionRootSql; trainingProgramSeed?: Promise<void> };
function databaseUrl() { if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required in hosted deployments."); return process.env.DATABASE_URL; }
function defaultDb(): ProductionRootSql { return globalForDb.trainingPostgres ??= createProductionDatabase(databaseUrl()).sql; }
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The shared hosted connection, for modules outside the training repository (profiles). */
export function hostedDatabase(): ProductionRootSql { return defaultDb(); }
function context(userId: string, options?: ProductionRepositoryOptions): Context { if (typeof userId !== "string" || !uuidPattern.test(userId)) throw new Error("A profile id is required for data access."); const root = (options?.sql ?? defaultDb()) as unknown as ProductionRootSql; return { userId, sql: root, root, injected: Boolean(options?.sql), onQuery: options?.onQuery }; }
function inTransaction(parent: Context, sql: QuerySql): Context { return { ...parent, sql }; }
function query(ctx: Context, label: ProductionQueryLabel): QuerySql { ctx.onQuery?.(label); return ctx.sql; }

/** Stores a day's not-yet-stored planned blocks in one statement, however many there are. */
async function insertPlannedBlocks(ctx: Context, label: ProductionQueryLabel, dayId: string, date: string, keys: readonly string[]): Promise<void> {
  if (keys.length === 0) return;
  await query(ctx, label)`
    insert into blocks (user_id,id,day_id,block_key,status)
    select ${ctx.userId}::uuid, planned.id, ${dayId}, planned.block_key, 'not_started'
    from unnest(${ctx.sql.array(keys.map((key) => virtualBlockId(date, key)))}::text[], ${ctx.sql.array(keys)}::text[]) as planned(id, block_key)
  `;
}

/** Deletes blocks in one statement. Fewer deleted than asked means the day changed while saving. */
async function deleteBlocks(ctx: Context, label: ProductionQueryLabel, ids: readonly string[], stale: () => Error): Promise<void> {
  if (ids.length === 0) return;
  const deleted = await query(ctx, label)`delete from blocks where user_id=${ctx.userId}::uuid and id = any(${ctx.sql.array(ids)}::text[]) returning id` as Row[];
  if (deleted.length !== ids.length) throw stale();
}

export const textDate = (value: unknown): string | null => value == null ? null : String(value instanceof Date ? value.toISOString() : value).slice(0, 10);
const iso = (value: unknown): string | null => value == null ? null : new Date(String(value)).toISOString();
const parse = <T>(value: unknown, fallback: T): T => { if (value == null) return fallback; if (typeof value === "object") return value as T; try { return JSON.parse(String(value)) as T; } catch { return fallback; } };
const json = (value: unknown): unknown => value ?? {};
const virtualBlockId = (date: string, blockKey: string): string => `${date}_${blockKey}`;
function virtualBlockReference(id: string): { date: string; blockKey: string } | null {
  const match = /^(\d{4}-\d{2}-\d{2})_(.+)$/.exec(id);
  if (!match) return null;
  assertIsoDate(match[1]);
  return { date: match[1], blockKey: match[2] };
}

async function activePlan(ctx: Context): Promise<BlockOnePlan> { const [row] = await query(ctx, "program")`select plan_json from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1` as Row[]; if (!row) throw new NoActiveProgramError(); return parse(row.plan_json, blockOnePlan); }
function programSummary(plan: BlockOnePlan, date: string): ProgramSummary { const weekNumber = Math.floor(calendarDaysBetween(plan.startsOn, date) / 7) + 1; return { id: plan.id, name: plan.name, version: plan.version, startsOn: plan.startsOn, weekNumber, totalWeeks: plan.totalWeeks, isCalibration: plan.calibrationWeeks.includes(weekNumber) }; }
async function rotationVariant(ctx: Context, plan: BlockOnePlan, originDate: string): Promise<string | null> {
  const rotation = rotationForDay(plan, calendarDayName(originDate));
  if (!rotation) return null;
  const [row] = await query(ctx, "lower-variant")`select count(*)::int as count from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and d.date < ${originDate}::date and b.status='complete' and b.block_key=any(${ctx.sql.array(rotation.keys)}::text[])` as Row[];
  return rotation.keys[Number(row?.count ?? 0) % rotation.keys.length];
}
function weekStateFromRow(row: Row | undefined, weekStart: string, plan: BlockOnePlan | undefined): WeekState { return row ? { mapping: parseWeekMapping(parse(row.mapping_json, null), weekStart, plan), previous: row.previous_mapping_json == null ? null : parseWeekMapping(parse(row.previous_mapping_json, null), weekStart, plan), revision: Number(row.revision) } : { mapping: {}, previous: null, revision: 0 }; }
async function readMapping(ctx: Context, plan: BlockOnePlan, weekStart: string): Promise<WeekState> { const [row] = await query(ctx, "week-state")`select mapping_json,previous_mapping_json,revision from week_adjustments where user_id=${ctx.userId}::uuid and program_id=${plan.id} and week_start=${weekStart}::date` as Row[]; return weekStateFromRow(row, weekStart, plan); }
async function resolvedPlan(ctx: Context, plan: BlockOnePlan, date: string, mapping?: WeekMapping, knownLower?: string): Promise<ResolvedPlanBlock[]> { const weekStart = weekStartForDate(plan, date); const saved = mapping ?? (await readMapping(ctx, plan, weekStart)).mapping; const origin = movableDates(weekStart, plan).includes(date) ? originForDate(weekStart, date, saved, plan) : null; const lowerDate = origin?.originDate ?? date; const lower = origin?.lowerVariant ?? pinnedLowerVariant(plan, lowerDate) ?? knownLower ?? await rotationVariant(ctx, plan, lowerDate); return resolvedBlocksForDate(weekStart, date, saved, lower, plan, await queueDay(ctx, plan, date)); }
/**
 * What a queue plan needs to resolve `date`, in one statement: completed queue
 * workouts, the date's stored blocks and its one-day edit. Undefined, with no
 * query, for a weekly plan. The queue's counterpart of `rotationVariant`.
 */
async function queueDay(ctx: Context, plan: BlockOnePlan, date: string): Promise<QueueDay | undefined> {
  if (!isQueuePlan(plan)) return undefined;
  const rows = await query(ctx, "lower-variant")`
    select 'completion'::text as row_kind, d.date::text as date, b.block_key as value from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and b.status='complete' and b.block_key=any(${ctx.sql.array(queueKeys(plan))}::text[])
    union all select 'stored', d.date::text, b.block_key from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and d.date=${date}::date
    union all select 'edit', d.date::text, d.workout_prescription_json::text from days d where d.user_id=${ctx.userId}::uuid and d.date=${date}::date and d.workout_prescription_json is not null
  ` as Array<{ row_kind: string; date: string; value: string }>;
  return {
    today: planToday(plan),
    storedKeys: [...rows.filter((row) => row.row_kind === "stored").map((row) => row.value), ...rows.filter((row) => row.row_kind === "edit").flatMap((row) => dayEditKeys(row.value))],
    completions: rows.filter((row) => row.row_kind === "completion").map((row) => ({ date: textDate(row.date)!, blockKey: row.value })),
  };
}
/** Workout keys a date holds: its stored blocks, whatever their status, and its one-day edit's workouts. */
function heldKeys(rows: readonly Row[], edit: unknown): string[] { return [...rows.map((row) => String(row.block_key)), ...dayEditKeys(edit)]; }
function pristine(row: Row): boolean { return row.status === "not_started" && !row.started_at && !row.completed_at && !row.replacement && !String(row.note ?? "").trim() && !row.session_prescription_json && !row.has_sets && !row.has_activities; }

function withDayWorkoutSlots(plan: BlockOnePlan, date: string, resolved: ResolvedPlanBlock[], stored: DayWorkoutPrescription | null): ResolvedDayPlanBlock[] {
  const slots = resolvedDaySlots(plan, date, resolved, stored);
  const defaults = new Map(resolved.map((item) => [item.block.key, item]));
  return slots.map((slot) => {
    const basis = defaults.get(slot.slotId)
      ?? (slot.original ? defaults.get(slot.original.key) : undefined)
      ?? defaults.get(slot.effective.key);
    return {
      block: slot.effective as PlanBlock,
      plannedDate: basis?.plannedDate ?? date,
      scheduledDate: basis?.scheduledDate ?? date,
      role: basis?.role ?? "movable_bundle",
      daySlotId: slot.slotId,
      dayProvenance: slot.provenance,
    };
  });
}

/** Stores the date's planned blocks. As in SQLite, a queue workout is stored only when it is the one being acted on (`materializeKey`). */
async function reconcileDay(ctx: Context, plan: BlockOnePlan, date: string, mapping: WeekMapping, prescribed?: ResolvedPlanBlock[], materializeKey?: string): Promise<{ dayId: string; resolved: ResolvedPlanBlock[] }> {
  const dayId = `day_${date}`;
  await query(ctx, "day-write")`insert into days (user_id,id,date,program_id) values (${ctx.userId}::uuid,${dayId},${date},${plan.id}) on conflict (user_id,date) do nothing`;
  const resolved = prescribed ?? await resolvedPlan(ctx, plan, date, mapping);
  const expected = new Set(resolved.map((item) => item.block.key));
  const knownMovable = new Set<string>(allMovableKeys(plan));
  const existing = await query(ctx, "day-write")`select b.*, exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id) as has_sets, exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id) as has_activities from blocks b where b.user_id=${ctx.userId}::uuid and b.day_id=${dayId}` as Row[];
  const unplanned = existing.filter((row) => !expected.has(row.block_key) && knownMovable.has(row.block_key));
  if (unplanned.some((row) => !pristine(row))) throw new Error("Training already started or recorded.");
  await deleteBlocks(ctx, "day-write", unplanned.map((row) => String(row.id)), () => new Error("The week changed while saving."));
  const after = await query(ctx, "day-write")`select block_key from blocks where user_id=${ctx.userId}::uuid and day_id=${dayId}` as Row[];
  const present = new Set(after.map((row) => row.block_key));
  const queued = new Set(queueKeys(plan));
  const missing = resolved.map((item) => item.block.key).filter((key) => !present.has(key) && (!queued.has(key) || key === materializeKey));
  await insertPlannedBlocks(ctx, "day-write", dayId, date, missing);
  return { dayId, resolved };
}

function setEntry(row: Row): SetEntry { return { id: Number(row.id), blockId: row.block_id, exerciseKey: row.exercise_key, setNumber: row.set_number, loadMode: row.load_mode, loadValue: row.load_value, loadUnit: row.load_unit, bandLabel: row.band_label, reps: row.reps, leftReps: row.left_reps, rightReps: row.right_reps, rir: row.rir, restSeconds: row.rest_seconds, details: parse(row.details_json, {}), completedAt: iso(row.completed_at) }; }
function activityEntry(row: Row): ActivityEntry { return { id: Number(row.id), blockId: row.block_id, activityKey: row.activity_key, status: row.status, durationSeconds: row.duration_seconds, details: parse(row.details_json, {}), completedAt: iso(row.completed_at) }; }
function loggedBaseline(row: Row): ExerciseBaseline { const entry = setEntry(row); const load = entry.loadMode === "named_band_assistance" ? entry.bandLabel : entry.loadMode === "added_weight" && entry.loadValue != null ? `+${entry.loadValue} ${entry.loadUnit ?? ""}`.trim() : entry.loadValue != null ? `${entry.loadValue} ${entry.loadUnit ?? ""}`.trim() : entry.loadMode === "bodyweight" ? "bodyweight" : entry.loadMode === "no_load" ? "no load" : null; const result = entry.leftReps != null || entry.rightReps != null ? `L ${entry.leftReps ?? "—"} / R ${entry.rightReps ?? "—"}` : entry.reps != null ? `${entry.reps} reps` : null; return { status: "available", basis: "logged_actual", label: `Last logged ${textDate(row.date)}: ${[load, result].filter(Boolean).join(" · ") || "completed set"}`, suggested: { loadMode: entry.loadMode, loadValue: entry.loadValue, loadUnit: entry.loadUnit, bandLabel: entry.bandLabel, reps: entry.reps, leftReps: entry.leftReps, rightReps: entry.rightReps, rir: null }, observed: { loadMode: entry.loadMode, loadValue: entry.loadValue, loadUnit: entry.loadUnit, bandLabel: entry.bandLabel, reps: entry.reps, leftReps: entry.leftReps, rightReps: entry.rightReps, rir: entry.rir }, provenance: { sourcePath: null, sourceLine: null, sourceDate: textDate(row.date), sourceSetId: entry.id, evidenceKind: "logged_set", confidence: "high" } }; }

async function weekBlockState(ctx: Context, plan: BlockOnePlan, weekStart: string): Promise<{ rows: WeekBlockState[]; resolve: VariantResolver; dayPrograms: Map<string, string>; queue: QueueWeekState }> {
  const weekEnd = addCalendarDays(weekStart, 6);
  const tagged = await query(ctx, "week-block-state")`with week_blocks as (select b.*, d.date, d.workout_prescription_json, exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id) as has_sets, exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id) as has_activities from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and d.date between ${weekStart}::date and ${weekEnd}::date) select 'block'::text as row_kind, coalesce(wb.date::text,'') as group_key, to_jsonb(wb) as payload from week_blocks wb union all select 'completion', d.date::text, jsonb_build_object('date', d.date::text, 'block_key', b.block_key) from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and b.status='complete' and b.block_key=any(${ctx.sql.array([...rotationKeys(plan), ...queueKeys(plan)])}::text[]) union all select 'week_day', d.date::text, jsonb_build_object('date', d.date::text, 'program_id', d.program_id, 'workout_prescription_json', d.workout_prescription_json) from days d where d.user_id=${ctx.userId}::uuid and d.date between ${weekStart}::date and ${weekEnd}::date` as Array<{ row_kind: string; group_key: string; payload: Row }>;
  const completions: RotationCompletion[] = tagged.filter((row) => row.row_kind === "completion").map((row) => ({ date: textDate(row.payload.date)!, blockKey: String(row.payload.block_key) })); const rows = tagged.filter((row) => row.row_kind === "block").map((row) => ({ ...row.payload, date: textDate(row.payload.date)! })) as WeekBlockState[];
  const dayPrograms = new Map(tagged.filter((row) => row.row_kind === "week_day").map((row) => [textDate(row.payload.date)!, String(row.payload.program_id)]));
  const dayEdits = new Map(tagged.filter((row) => row.row_kind === "week_day" && row.payload.workout_prescription_json != null).map((row) => [textDate(row.payload.date)!, row.payload.workout_prescription_json as unknown]));
  return { rows, resolve: (originDate) => rotationVariantBefore(plan, originDate, completions), dayPrograms, queue: { completions, dayEdits } };
}
async function currentEvidence(ctx: Context, blockIds: string[]): Promise<TaggedEvidenceRow[]> { if (!blockIds.length) return []; return await query(ctx, "current-evidence")`select 'set'::text as row_kind,s.block_id as group_key,to_jsonb(s) as payload from sets s where s.user_id=${ctx.userId}::uuid and s.block_id=any(${ctx.sql.array(blockIds)}::text[]) union all select 'activity',a.block_id,to_jsonb(a) from activities a where a.user_id=${ctx.userId}::uuid and a.block_id=any(${ctx.sql.array(blockIds)}::text[])` as TaggedEvidenceRow[]; }

function appendToMap<T>(target: Map<string, T[]>, key: string, value: T) { target.set(key, [...(target.get(key) ?? []), value]); }
function assembleBlocks(date: string, rows: Row[], resolved: ResolvedDayPlanBlock[], current: TaggedEvidenceRow[], prior: TaggedEvidenceRow[]): TrainingBlock[] {
  const resolutionByKey = new Map(resolved.map((item) => [item.block.key, item])); const order = new Map(resolved.map((item, index) => [item.block.key, index])); const currentSets = new Map<string, SetEntry[]>(); const currentActivities = new Map<string, ActivityEntry[]>(); const previousBlocks = new Map<string, Row>(); const previousSets = new Map<string, SetEntry[]>(); const previousActivities = new Map<string, ActivityEntry[]>(); const baselines = new Map<string, ExerciseBaseline>();
  for (const row of current) { if (row.row_kind === "set") appendToMap(currentSets, row.group_key, setEntry(row.payload)); else appendToMap(currentActivities, row.group_key, activityEntry(row.payload)); }
  for (const row of prior) { if (row.row_kind === "previous_block") previousBlocks.set(row.group_key, row.payload); else if (row.row_kind === "previous_set") appendToMap(previousSets, row.group_key, setEntry(row.payload)); else if (row.row_kind === "previous_activity") appendToMap(previousActivities, row.group_key, activityEntry(row.payload)); else if (row.row_kind === "baseline") baselines.set(row.group_key, loggedBaseline(row.payload)); }
  for (const values of currentSets.values()) values.sort((a,b)=>a.id-b.id); for (const values of currentActivities.values()) values.sort((a,b)=>a.id-b.id); for (const values of previousSets.values()) values.sort((a,b)=>a.exerciseKey.localeCompare(b.exerciseKey)||a.setNumber-b.setNumber||a.id-b.id); for (const values of previousActivities.values()) values.sort((a,b)=>a.id-b.id);
  return rows.map((row) => {
    const item = resolutionByKey.get(row.block_key);
    const snapshot = parseSessionPrescription(row.session_prescription_json);
    if (!item && !snapshot) throw new Error(`Block ${row.block_key} is not prescribed for ${date}.`);
    const previous = previousBlocks.get(row.block_key);
    const planned = snapshot ? { ...snapshot.block, activities: snapshot.slots.filter((slot) => slot.disposition === "active").map((slot) => slot.effective) } : item!.block;
    return {
      id: row.id, dayId: row.day_id, blockKey: row.block_key, name: planned.name, kind: planned.kind, status: row.status, category: planned.category,
      required: planned.required, estimatedMinutes: planned.estimatedMinutes, summary: planned.summary, ...(planned.setupNotes ? { setupNotes: planned.setupNotes } : {}),
      startedAt: iso(row.started_at), completedAt: iso(row.completed_at), note: row.note, replacement: parse(row.replacement, null),
      sessionPrescription: snapshot, prescriptionRevision: Number(row.prescription_revision ?? 0),
      daySlotId: item?.daySlotId ?? row.block_key,
      dayProvenance: item?.dayProvenance ?? { kind: "prescribed" },
      prescription: { activities: planned.activities.map((activity) => ({ ...activity, ...(activity.baseline ? { baseline: baselines.get(activity.key) ?? activity.baseline } : {}) })) },
      actual: { sets: currentSets.get(row.id) ?? [], activities: currentActivities.get(row.id) ?? [] },
      previousPerformance: previous ? { date: textDate(previous.date)!, status: previous.status, sets: previousSets.get(row.block_key) ?? [], activities: previousActivities.get(row.block_key) ?? [] } : null,
      schedule: { role: item?.role ?? "movable_bundle", plannedDate: item?.plannedDate ?? date, scheduledDate: date, adjusted: Boolean(item && item.plannedDate !== date) },
    } satisfies TrainingBlock;
  }).sort((a, b) => (order.get(a.blockKey) ?? 999) - (order.get(b.blockKey) ?? 999));
}

function pushMap<T>(target: Map<string, T[]>, key: string, value: T): void {
  const values = target.get(key);
  if (values) values.push(value);
  else target.set(key, [value]);
}

async function readBulkProjection(ctx: Context, dates: string[]): Promise<BulkProjection> {
  const rows = await query(ctx, "bulk-state")`
    with active_program as (
      select * from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1
    ), requested_dates(date) as (
      select distinct unnest(${ctx.sql.array(dates)}::text[])::date
    )
    select 'program'::text as row_kind, ap.id as group_key, to_jsonb(ap) as payload
    from programs ap where ap.user_id=${ctx.userId}::uuid and (ap.active=true or exists(select 1 from days d where d.user_id=ap.user_id and d.program_id=ap.id and d.date=any(${ctx.sql.array(dates)}::text[]::date[])))
    union all
    select 'day', d.date::text, to_jsonb(d)
    from days d join requested_dates rd on rd.date=d.date
    where d.user_id=${ctx.userId}::uuid
    union all
    select 'block', d.date::text, to_jsonb(b) || jsonb_build_object(
      'date', d.date::text,
      'has_sets', exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id),
      'has_activities', exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id)
    )
    from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id
    where b.user_id=${ctx.userId}::uuid and exists (
      select 1 from requested_dates rd
      where d.date between rd.date - extract(dow from rd.date)::int
        and rd.date - extract(dow from rd.date)::int + 6
    )
    union all
    select 'week_day', d.date::text, jsonb_build_object('date', d.date::text, 'program_id', d.program_id, 'workout_prescription_json', d.workout_prescription_json)
    from days d
    where d.user_id=${ctx.userId}::uuid and exists (
      select 1 from requested_dates rd
      where d.date between rd.date - extract(dow from rd.date)::int
        and rd.date - extract(dow from rd.date)::int + 6
    )
    union all
    select 'week', wa.week_start::text, to_jsonb(wa)
    from week_adjustments wa where wa.user_id=${ctx.userId}::uuid
    union all
    select 'lower', d.date::text, jsonb_build_object('date', d.date::text, 'block_key', b.block_key)
    from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id
    where b.user_id=${ctx.userId}::uuid and b.status='complete' and (
      b.block_key in ('lower_a','lower_b')
      or b.block_key in (select jsonb_path_query(case when jsonb_typeof(rp.plan_json)='string' then (rp.plan_json #>> '{}')::jsonb else rp.plan_json end, '$.rotations[*].variants[*].key') #>> '{}' from programs rp where rp.user_id=${ctx.userId}::uuid)
      or b.block_key in (select jsonb_path_query(case when jsonb_typeof(qp.plan_json)='string' then (qp.plan_json #>> '{}')::jsonb else qp.plan_json end, '$.queue[*].key') #>> '{}' from programs qp where qp.user_id=${ctx.userId}::uuid)
    )
  ` as BulkStateRow[];

  const program = rows.find((row) => row.row_kind === "program" && row.payload.active)?.payload;
  const plans = new Map(rows.filter((row) => row.row_kind === "program").map((row) => [String(row.payload.id), parse<BlockOnePlan>(row.payload.plan_json, blockOnePlan)]));
  const days = new Map<string, Row>();
  const blocksByDate = new Map<string, Row[]>();
  const weekStates = new Map<string, WeekState>();
  const completions: RotationCompletion[] = [];
  const dayPrograms = new Map<string, string>();
  const dayEdits = new Map<string, unknown>();
  // A text driver parameter cast to jsonb can arrive as a JSON string scalar; the SQL above and parse() both accept either form.

  for (const row of rows) {
    if (row.row_kind === "day") {
      const date = textDate(row.payload.date) ?? row.group_key;
      days.set(date, { ...row.payload, date });
    } else if (row.row_kind === "block") {
      const date = textDate(row.payload.date) ?? row.group_key;
      pushMap(blocksByDate, date, { ...row.payload, date });
    } else if (row.row_kind === "week") {
      const weekStart = textDate(row.payload.week_start) ?? row.group_key;
      // Only weeks of a loaded plan are ever looked up; a week saved under another plan cannot be read with this one's rules.
      const weekPlan = plans.get(String(row.payload.program_id));
      if (weekPlan) weekStates.set(`${row.payload.program_id}:${weekStart}`, weekStateFromRow(row.payload, weekStart, weekPlan));
    } else if (row.row_kind === "lower") {
      completions.push({ date: textDate(row.payload.date) ?? row.group_key, blockKey: String(row.payload.block_key) });
    } else if (row.row_kind === "week_day") {
      dayPrograms.set(textDate(row.payload.date) ?? row.group_key, String(row.payload.program_id));
      if (row.payload.workout_prescription_json != null) dayEdits.set(textDate(row.payload.date) ?? row.group_key, row.payload.workout_prescription_json);
    }
  }

  return {
    plan: program ? parse(program.plan_json, blockOnePlan) : null,
    plans,
    days,
    blocksByDate,
    weekStates,
    completions,
    dayPrograms,
    dayEdits,
  };
}

function requireProjectionPlan(projection: BulkProjection): BlockOnePlan {
  if (!projection.plan) throw new NoActiveProgramError();
  return projection.plan;
}

function projectionPlanForDate(projection: BulkProjection, date: string): BlockOnePlan {
  const day = projection.days.get(date);
  if (!day) return requireProjectionPlan(projection);
  const plan = projection.plans.get(String(day.program_id));
  if (!plan) throw new Error("The stored workout program is unavailable.");
  return plan;
}

function resolvedProjectionForDate(projection: BulkProjection, plan: BlockOnePlan, date: string): ResolvedDayPlanBlock[] {
  const weekStart = weekStartForDate(plan, date);
  const mapping = projection.weekStates.get(`${plan.id}:${weekStart}`)?.mapping ?? {};
  const origin = movableDates(weekStart, plan).includes(date) ? originForDate(weekStart, date, mapping, plan) : null;
  const lowerDate = origin?.originDate ?? date;
  const lower = origin?.lowerVariant ?? pinnedLowerVariant(plan, lowerDate) ?? rotationVariantBefore(plan, lowerDate, projection.completions);
  const rows = projection.blocksByDate.get(date) ?? [];
  const edit = projection.days.get(date)?.workout_prescription_json;
  const queue = isQueuePlan(plan) ? { today: planToday(plan), storedKeys: heldKeys(rows, edit), completions: projection.completions } : undefined;
  const resolved = preserveLowerIdentity(resolvedBlocksForDate(weekStart, date, mapping, lower, plan, queue), plan, rows.map((row) => String(row.block_key)));
  const stored = parseDayWorkoutPrescription(edit);
  return withDayWorkoutSlots(plan, date, resolved, stored);
}

function projectionRowsForDate(projection: BulkProjection, date: string, resolved: ResolvedPlanBlock[]): Row[] {
  const persisted = new Map((projection.blocksByDate.get(date) ?? []).map((row) => [String(row.block_key), row]));
  const dayId = String(projection.days.get(date)?.id ?? `day_${date}`);
  return resolved.map((item) => persisted.get(item.block.key) ?? {
    id: virtualBlockId(date, item.block.key),
    day_id: dayId,
    block_key: item.block.key,
    status: "not_started",
    replacement: null,
    started_at: null,
    completed_at: null,
    note: null,
  });
}

async function bulkPriorEvidence(ctx: Context, dates: string[], blockKeys: string[], exerciseKeys: string[]): Promise<BulkPriorEvidenceRow[]> {
  if (!dates.length || (!blockKeys.length && !exerciseKeys.length)) return [];
  return await query(ctx, "bulk-prior-evidence")`
    with requested_dates(target_date) as (
      select distinct unnest(${ctx.sql.array(dates)}::text[])::date
    ), requested_blocks(block_key) as (
      select distinct unnest(${ctx.sql.array(blockKeys)}::text[])
    ), latest_blocks as (
      select distinct on (rd.target_date,b.block_key) rd.target_date,b.*,d.date
      from requested_dates rd
      join blocks b on b.user_id=${ctx.userId}::uuid and b.block_key in (select block_key from requested_blocks)
      join days d on d.user_id=b.user_id and d.id=b.day_id
      where d.date<rd.target_date and b.status<>'not_started'
      order by rd.target_date,b.block_key,d.date desc,b.id desc
    ), requested_exercises(exercise_key) as (
      select distinct unnest(${ctx.sql.array(exerciseKeys)}::text[])
    ), latest_sets as (
      select distinct on (rd.target_date,s.exercise_key) rd.target_date,s.*,d.date
      from requested_dates rd
      join sets s on s.user_id=${ctx.userId}::uuid and s.exercise_key in (select exercise_key from requested_exercises)
      join blocks b on b.user_id=s.user_id and b.id=s.block_id
      join days d on d.user_id=b.user_id and d.id=b.day_id
      where d.date<rd.target_date and s.completed_at is not null
      order by rd.target_date,s.exercise_key,d.date desc,s.completed_at desc,s.id desc
    )
    select lb.target_date::text,'previous_block'::text as row_kind,lb.block_key as group_key,to_jsonb(lb) - 'target_date' as payload
    from latest_blocks lb
    union all
    select lb.target_date::text,'previous_set',lb.block_key,to_jsonb(s)
    from latest_blocks lb join sets s on s.user_id=lb.user_id and s.block_id=lb.id
    union all
    select lb.target_date::text,'previous_activity',lb.block_key,to_jsonb(a)
    from latest_blocks lb join activities a on a.user_id=lb.user_id and a.block_id=lb.id
    union all
    select ls.target_date::text,'baseline',ls.exercise_key,to_jsonb(ls) - 'target_date'
    from latest_sets ls
  ` as BulkPriorEvidenceRow[];
}

async function hydrateProjectionDates(ctx: Context, projection: BulkProjection, dates: string[]): Promise<HistoryDay[]> {
  const resolvedByDate = new Map<string, ResolvedDayPlanBlock[]>();
  const rowsByDate = new Map<string, Row[]>();
  for (const date of dates) {
    const resolved = resolvedProjectionForDate(projection, projectionPlanForDate(projection, date), date);
    resolvedByDate.set(date, resolved);
    rowsByDate.set(date, projectionRowsForDate(projection, date, resolved));
  }

  const allRows = [...rowsByDate.values()].flat();
  const blockKeys = [...new Set(allRows.map((row) => String(row.block_key)))];
  const exerciseKeys = [...new Set([...resolvedByDate.values()].flatMap((resolved) => resolved.flatMap((item) => item.block.activities.filter((activity) => activity.baseline).map((activity) => activity.key))))];
  const [current, prior] = await Promise.all([
    currentEvidence(ctx, allRows.map((row) => String(row.id))),
    bulkPriorEvidence(ctx, dates, blockKeys, exerciseKeys),
  ]);
  const currentByBlock = new Map<string, TaggedEvidenceRow[]>();
  for (const row of current) pushMap(currentByBlock, row.group_key, row);
  const priorByDate = new Map<string, TaggedEvidenceRow[]>();
  for (const row of prior) pushMap(priorByDate, textDate(row.target_date) ?? String(row.target_date), row);

  return dates.map((date) => {
    const dateRows = rowsByDate.get(date) ?? [];
    const currentRows = dateRows.flatMap((row) => currentByBlock.get(String(row.id)) ?? []);
    return {
      date,
      dayName: calendarDayName(date),
      programWeek: programSummary(projectionPlanForDate(projection, date), date).weekNumber,
      blocks: assembleBlocks(date, dateRows, resolvedByDate.get(date) ?? [], currentRows, priorByDate.get(date) ?? []),
    };
  });
}

function bundleRowsFromState(plan: BlockOnePlan, states: WeekBlockState[], date: string, mapping: WeekMapping, resolve: VariantResolver): WeekBlockState[] {
  const weekStart = weekStartForDate(plan, date);
  const origin = originForDate(weekStart, date, mapping, plan);
  const rotation = rotationForDay(plan, calendarDayName(origin.originDate));
  const concrete = rotation && !origin.lowerVariant ? { ...origin, lowerVariant: pinnedLowerVariant(plan, origin.originDate) ?? resolve(origin.originDate) ?? undefined } : origin;
  const keys = new Set(bundleBlocks(concrete, plan).map((block) => block.key));
  const rotationInBundle = Boolean(rotation && rotation.keys.some((key) => keys.has(key)));
  return states.filter((row) => row.date === date && (keys.has(row.block_key) || (rotationInBundle && rotation!.keys.includes(row.block_key))));
}
function bundleIsPristineFromState(plan: BlockOnePlan, states: WeekBlockState[], date: string, mapping: WeekMapping, resolve: VariantResolver) { return bundleRowsFromState(plan,states,date,mapping,resolve).every(pristine); }
/**
 * Dates in the week that follow a plan other than `plan`: a stored day keeps
 * the plan it was stored under, and a date with no stored day follows the
 * active plan. Such a date cannot be changed by a swap under `plan`.
 */
function datesOnAnotherPlan(plan: BlockOnePlan, weekStart: string, dayPrograms: ReadonlyMap<string, string>, activeId: string | undefined): Set<string> {
  return new Set(Array.from({ length: 7 }, (_, offset) => addCalendarDays(weekStart, offset)).filter((date) => (dayPrograms.get(date) ?? activeId) !== plan.id));
}
/** The rotation variant a fixed day shows, in the order Today resolves it: stored workout, pin, then rotation position. */
function fixedDayVariant(plan: BlockOnePlan, date: string, blockState: WeekBlockState[], resolve: VariantResolver): string | null {
  const rotation = rotationForDay(plan, calendarDayName(date));
  if (!rotation) return null;
  const stored = blockState.filter((row) => row.date === date && rotation.keys.includes(row.block_key)).map((row) => String(row.block_key)).sort()[0];
  return stored ?? pinnedLowerVariant(plan, date) ?? resolve(date);
}
function assembleWeekSchedule(
  plan: BlockOnePlan,
  weekStart: string,
  state: WeekState,
  today: string,
  blockState: WeekBlockState[],
  resolve: VariantResolver,
  foreign: ReadonlySet<string> = new Set(),
  queue: QueueWeekState = { completions: [], dayEdits: new Map() },
): WeekScheduleResponse {
  assertProgramWeek(plan, weekStart);
  if (isQueuePlan(plan)) {
    const queueDays = Array.from({ length: 7 }, (_, offset) => addCalendarDays(weekStart, offset)).map((date) => queueWeekDay(plan, date, {
      today,
      storedKeys: heldKeys(blockState.filter((row) => row.date === date), queue.dayEdits.get(date)),
      completions: queue.completions,
    }));
    return { program: programSummary(plan, weekStart), weekStart, weekEnd: addCalendarDays(weekStart, 6), today, revision: state.revision, days: queueDays, undo: null };
  }
  const movable = new Set(movableDates(weekStart, plan));
  const editedDates = new Set(blockState.filter((row) => row.workout_prescription_json != null).map((row) => row.date));
  const days: WeekScheduleDay[] = Array.from({ length: 7 }, (_, offset) => addCalendarDays(weekStart, offset)).map((date) => {
    const isMovable = movable.has(date);
    const origin = isMovable ? originForDate(weekStart, date, state.mapping, plan) : null;
    const rotation = origin ? rotationForDay(plan, calendarDayName(origin.originDate)) : null;
    const pinnedLower = rotation ? blockState.find((row) => row.date === date && rotation.keys.includes(row.block_key) && (row.session_prescription_json != null || !pristine(row)))?.block_key as string | undefined : undefined;
    const concrete: BundleOrigin | null = origin && rotation
      ? { ...origin, lowerVariant: pinnedLower ?? origin.lowerVariant ?? pinnedLowerVariant(plan, origin.originDate) ?? resolve(origin.originDate) ?? undefined }
      : origin;
    const bundle = concrete ? bundleBlocks(concrete, plan) : [];
    const main = bundle.find((block) => block.category === "main") ?? bundle[0];
    const anchored = dateBoundBlocks(date, plan, isMovable ? undefined : fixedDayVariant(plan, date, blockState, resolve));
    const clean = isMovable ? bundleIsPristineFromState(plan, blockState, date, state.mapping, resolve) : false;
    const unavailableReason: WeekScheduleDay["unavailableReason"] = date <= today
      ? "past_or_today"
      : !isMovable
        ? "fixed_day"
        : foreign.has(date)
          ? "other_plan"
          : editedDates.has(date)
            ? "day_edited"
            : !clean
              ? "bundle_started"
              : null;
    const fixedMain = anchored.find((item) => item.block.category === "main")?.block;
    return {
      date,
      dayName: calendarDayName(date),
      focus: main?.name ?? fixedMain?.name ?? "Training",
      movableBundle: concrete && main ? {
        originDate: concrete.originDate,
        originDayName: calendarDayName(concrete.originDate),
        adjusted: concrete.originDate !== date,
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
    const recorded = dates.some((date) => !bundleIsPristineFromState(plan, blockState, date, state.mapping, resolve));
    undo = {
      dates,
      canUndo: !past && !edited && !otherPlan && !recorded,
      unavailableReason: past ? "past_or_today" : edited ? "day_edited" : otherPlan ? "other_plan" : recorded ? "bundle_started" : null,
    };
  }
  return { program: programSummary(plan, weekStart), weekStart, weekEnd: addCalendarDays(weekStart, 6), today, revision: state.revision, days, undo };
}
function assembleToday(date:string,dayId:string,plan:BlockOnePlan,blocks:TrainingBlock[],weekSchedule:WeekScheduleResponse,storedDay:Row|undefined):TodayResponse { const completedBlocks=blocks.filter((block)=>terminal.has(block.status));const open=blocks.filter((block)=>!terminal.has(block.status));const mainBlock=open.find((block)=>block.status==="in_progress")??open.find((block)=>block.category==="main")??open.find((block)=>block.required)??null;const required=blocks.filter((block)=>block.required);return{date,dayId,dayName:calendarDayName(date),program:programSummary(plan,date),progress:{requiredCompleted:required.filter((block)=>block.status==="complete"||block.status==="replaced").length,requiredTotal:required.length},mainBlock,laterBlocks:open.filter((block)=>block.id!==mainBlock?.id&&block.category!=="optional"),optionalBlocks:open.filter((block)=>block.id!==mainBlock?.id&&block.category==="optional"),completedBlocks,weekSchedule,dayWorkoutPrescription:parseDayWorkoutPrescription(storedDay?.workout_prescription_json),dayWorkoutRevision:Number(storedDay?.workout_prescription_revision??0),workoutLibrary:programWorkoutLibrary(plan)}; }

export async function getToday(userId: string, date: string, options?: ProductionRepositoryOptions): Promise<TodayResponse> {
  assertIsoDate(date);
  const ctx = context(userId, options);
  const projection = await readBulkProjection(ctx, [date]);
  const plan = projectionPlanForDate(projection, date);
  const offset = calendarDaysBetween(plan.startsOn, date);
  if (offset < 0) throw new BeforeProgramStartError();
  const [session] = await hydrateProjectionDates(ctx, projection, [date]);
  const weekStart = weekStartForDate(plan, date);
  const weekEnd = addCalendarDays(weekStart, 6);
  const weekRows = [...projection.blocksByDate.entries()].flatMap(([rowDate, rows]) =>
    rowDate >= weekStart && rowDate <= weekEnd
      ? rows.map((row) => ({
          ...row,
          date: rowDate,
          has_sets: Boolean(row.has_sets),
          has_activities: Boolean(row.has_activities),
        }) as WeekBlockState)
      : [],
  );
  const state = projection.weekStates.get(`${plan.id}:${weekStart}`) ?? { mapping: {}, previous: null, revision: 0 };
  return assembleToday(
    date,
    String(projection.days.get(date)?.id ?? `day_${date}`),
    plan,
    session.blocks,
    assembleWeekSchedule(plan, weekStart, state, planToday(plan), weekRows, (originDate) => rotationVariantBefore(plan, originDate, projection.completions), datesOnAnotherPlan(plan, weekStart, projection.dayPrograms, projection.plan?.id), { completions: projection.completions, dayEdits: projection.dayEdits }),
    projection.days.get(date),
  );
}
export function getTodayWithSql(userId:string,date:string,sql:Sql | ProductionRootSql,onQuery?:(label:ProductionQueryLabel)=>void):Promise<TodayResponse>{return getToday(userId,date,{sql,onQuery});}

export async function mutateDayWorkouts(userId: string, date: string, input: DayWorkoutMutationInput, options?: ProductionRepositoryOptions): Promise<TodayResponse> {
  assertIsoDate(date);
  const ctx = context(userId, options);
  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    const [programRow] = await query(tx, "mutation")`
      select p.id,p.plan_json
      from programs p
      where p.user_id=${ctx.userId}::uuid and p.id=coalesce(
        (select program_id from days where user_id=${ctx.userId}::uuid and date=${date}::date),
        (select id from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1)
      )
    ` as Row[];
    if (!programRow) throw new NoActiveProgramError();
    const plan = parse<BlockOnePlan>(programRow.plan_json, blockOnePlan);
    if (date < planToday(plan)) throw new Error("Past dates cannot be changed.");
    const offset = calendarDaysBetween(plan.startsOn, date);
    if (offset < 0) throw new BeforeProgramStartError();

    const dayId = `day_${date}`;
    await query(tx, "mutation")`
      insert into days (user_id,id,date,program_id)
      values (${ctx.userId}::uuid,${dayId},${date}::date,${plan.id})
      on conflict (user_id,date) do nothing
    `;
    const [day] = await query(tx, "mutation")`
      select d.*,p.plan_json
      from days d join programs p on p.user_id=d.user_id and p.id=d.program_id
      where d.user_id=${ctx.userId}::uuid and d.date=${date}::date
      for update of d
    ` as Row[];
    if (!day) throw new Error("Training day not found.");
    const revision = Number(day.workout_prescription_revision ?? 0);
    if (revision !== input.expectedRevision) throw new StaleDayError();

    const storedPlan = parse<BlockOnePlan>(day.plan_json, blockOnePlan);
    const defaults = await resolvedPlan(tx, storedPlan, date);
    const existingSnapshot = parseDayWorkoutPrescription(day.workout_prescription_json);
    const snapshot = existingSnapshot ?? createDayWorkoutPrescription(storedPlan, date, defaults);
    const blockRows = await query(tx, "mutation")`
      select b.*,
        exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id) as has_sets,
        exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id) as has_activities
      from blocks b
      where b.user_id=${ctx.userId}::uuid and b.day_id=${day.id}
      for update of b
    ` as Row[];
    const rowsByKey = new Map(blockRows.map((row) => [String(row.block_key), row]));
    const next = applyDayWorkoutOperation(snapshot, input.operation, programWorkoutLibrary(storedPlan), {
      changedAt: new Date().toISOString(),
      addedSlotId: input.operation.type === "add" ? `added:${randomUUID()}` : undefined,
      isPristine: (slot) => {
        const row = rowsByKey.get(slot.effective.key);
        return !row || pristine(row);
      },
    });

    const nextKeys = new Set(next.slots.map((slot) => slot.effective.key));
    const removedKeys = new Set(snapshot.slots.map((slot) => slot.effective.key).filter((key) => !nextKeys.has(key)));
    const removedRows = [...removedKeys].flatMap((key) => rowsByKey.get(key) ?? []);
    if (removedRows.some((row) => !pristine(row))) throw new Error("This workout has started and can no longer be changed.");
    await deleteBlocks(tx, "mutation", removedRows.map((row) => String(row.id)), () => new StaleDayError());
    const currentKeys = new Set(snapshot.slots.map((slot) => slot.effective.key));
    // A queue workout chosen for the date lives in the edit until it is started; a stored row would outlast a restore.
    const queued = new Set(queueKeys(storedPlan));
    await insertPlannedBlocks(tx, "mutation", String(day.id), date, [...nextKeys].filter((key) => !currentKeys.has(key) && !rowsByKey.has(key) && !queued.has(key)));

    const activeOverride = next.slots.some((slot) => slot.provenance.kind !== "prescribed");
    const updated = await query(tx, "mutation")`
      update days
      set workout_prescription_json=${activeOverride ? json(next) : null}::jsonb,
          workout_prescription_revision=workout_prescription_revision+1
      where user_id=${ctx.userId}::uuid and id=${day.id} and workout_prescription_revision=${revision}
      returning workout_prescription_revision
    ` as Row[];
    if (updated.length !== 1) throw new StaleDayError();
  });
  return getToday(userId, date, options);
}

async function materializeBlockForMutation(ctx: Context, id: string): Promise<Row> {
  const existing = await query(ctx, "mutation")`select b.*,d.date,d.workout_prescription_json,d.workout_prescription_revision,p.plan_json from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id join programs p on p.user_id=d.user_id and p.id=d.program_id where b.user_id=${ctx.userId}::uuid and b.id=${id} for update of b` as Row[];
  if (existing[0]) return existing[0];
  const reference = virtualBlockReference(id);
  if (!reference) throw new Error("Block not found.");
  const [programRow] = await query(ctx, "program")`
    select p.plan_json,d.workout_prescription_json,d.workout_prescription_revision
    from programs p
    left join days d on d.user_id=p.user_id and d.program_id=p.id and d.date=${reference.date}::date
    where p.user_id=${ctx.userId}::uuid and p.id=coalesce((select program_id from days where user_id=${ctx.userId}::uuid and date=${reference.date}::date),(select id from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1))
  ` as Row[];
  if (!programRow) throw new NoActiveProgramError();
  const plan = parse<BlockOnePlan>(programRow.plan_json, blockOnePlan);
  const offset = calendarDaysBetween(plan.startsOn, reference.date);
  if (offset < 0) throw new Error("Block not found.");
  const weekStart = weekStartForDate(plan, reference.date);
  await query(ctx, "mutation")`insert into week_adjustments (user_id,program_id,week_start,mapping_json,revision,updated_at) values (${ctx.userId}::uuid,${plan.id},${weekStart}::date,'{}'::jsonb,0,now()) on conflict do nothing`;
  const [week] = await query(ctx, "mutation")`select mapping_json,previous_mapping_json,revision from week_adjustments where user_id=${ctx.userId}::uuid and program_id=${plan.id} and week_start=${weekStart}::date for update` as Row[];
  await query(ctx, "mutation")`select pg_advisory_xact_lock(hashtext('training-log:lower-alternation:' || ${ctx.userId}::text))`;
  const state = weekStateFromRow(week, weekStart, plan);
  const defaults = await resolvedPlan(ctx, plan, reference.date, state.mapping);
  const resolved = withDayWorkoutSlots(plan, reference.date, defaults, parseDayWorkoutPrescription(programRow.workout_prescription_json));
  if (!resolved.some((item) => item.block.key === reference.blockKey)) throw new Error("Block not found.");
  await reconcileDay(ctx, plan, reference.date, state.mapping, resolved, reference.blockKey);
  const [materialized] = await query(ctx, "mutation")`select b.*,d.date,d.workout_prescription_json,d.workout_prescription_revision,p.plan_json from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id join programs p on p.user_id=d.user_id and p.id=d.program_id where b.user_id=${ctx.userId}::uuid and b.id=${id} for update of b` as Row[];
  if (!materialized) throw new Error("Block not found.");
  return materialized;
}

export async function getBlock(userId: string, id: string, options?: ProductionRepositoryOptions) {
  const ctx = context(userId, options);
  const [row] = await query(ctx, "block-context")`
    select b.*,d.date,d.workout_prescription_json,d.workout_prescription_revision,p.plan_json,wa.mapping_json,
      (select coalesce(jsonb_agg(jsonb_build_object('date', ld.date::text, 'blockKey', lb.block_key)), '[]'::jsonb) from blocks lb join days ld on ld.user_id=lb.user_id and ld.id=lb.day_id where lb.user_id=b.user_id and ld.date<d.date and lb.status='complete' and (lb.block_key in ('lower_a','lower_b') or lb.block_key in (select jsonb_path_query(case when jsonb_typeof(p.plan_json)='string' then (p.plan_json #>> '{}')::jsonb else p.plan_json end, '$.rotations[*].variants[*].key') #>> '{}') or lb.block_key in (select jsonb_path_query(case when jsonb_typeof(p.plan_json)='string' then (p.plan_json #>> '{}')::jsonb else p.plan_json end, '$.queue[*].key') #>> '{}'))) as rotation_completions,
      (select coalesce(jsonb_agg(sb.block_key), '[]'::jsonb) from blocks sb where sb.user_id=b.user_id and sb.day_id=b.day_id) as day_block_keys
    from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id join programs p on p.user_id=d.user_id and p.id=d.program_id
    left join week_adjustments wa on wa.user_id=p.user_id and wa.program_id=p.id and wa.week_start=d.date-extract(dow from d.date)::int
    where b.user_id=${ctx.userId}::uuid and b.id=${id}` as Row[];
  if (!row) throw new Error("Block not found.");
  const plan = parse<BlockOnePlan>(row.plan_json, blockOnePlan);
  const date = textDate(row.date)!;
  const weekStart = weekStartForDate(plan, date);
  const mapping = parseWeekMapping(parse(row.mapping_json, null), weekStart, plan);
  const originDate = movableDates(weekStart, plan).includes(date) ? originForDate(weekStart, date, mapping, plan).originDate : date;
  const completions = parse<RotationCompletion[]>(row.rotation_completions, []);
  const unresolved = rotationVariantBefore(plan, originDate, completions);
  const queue = isQueuePlan(plan) ? { today: planToday(plan), storedKeys: [...parse<string[]>(row.day_block_keys, []), ...dayEditKeys(row.workout_prescription_json)], completions } : undefined;
  const defaults = preserveLowerIdentity(resolvedBlocksForDate(weekStart, date, mapping, unresolved, plan, queue), plan, [row.block_key]);
  const resolved = withDayWorkoutSlots(plan, date, defaults, parseDayWorkoutPrescription(row.workout_prescription_json));
  const snapshot = parseSessionPrescription(row.session_prescription_json);
  // Persisted rotation blocks keep their identity even after later completion changes alternation.
  if (!resolved.some((item) => item.block.key === row.block_key) && rotationKeys(plan).includes(row.block_key)) {
    const alternative = resolvedBlocksForDate(weekStart, date, mapping, row.block_key, plan).find((item) => item.block.key === row.block_key);
    if (alternative) resolved.push({ ...alternative, daySlotId: alternative.block.key, dayProvenance: { kind: "prescribed" } });
  }
  const library = programExerciseLibrary(plan);
  for (const activity of (snapshot?.slots.map((slot) => slot.effective) ?? resolved.flatMap((item) => item.block.activities)).filter((item) => item.type === "exercise")) if (!library.some((item) => item.key === activity.key)) library.push(activity);
  const [current, prior] = await Promise.all([currentEvidence(ctx, [id]), blockMemoryEvidence(ctx, date, String(row.block_key), library.map((activity) => activity.key))]);
  const [block] = assembleBlocks(date, [row], resolved, current, prior.filter((item) => item.row_kind !== "memory") as TaggedEvidenceRow[]);
  block.exerciseLibrary = library;
  block.exerciseMemory = assembleExerciseMemory(date, library, prior.filter((item) => item.row_kind === "memory").map((item) => ({ date: textDate(item.payload.date)!, set: setEntry(item.payload) })));
  return { block, date, program: programSummary(plan, date) };
}

async function blockMemoryEvidence(ctx: Context, date: string, blockKey: string, keys: string[]): Promise<Array<{ row_kind: string; group_key: string; payload: Row }>> {
  return await query(ctx, "exercise-memory")`
    with history as (
      select s.*, d.date,
        dense_rank() over(partition by s.exercise_key order by d.date desc,s.block_id desc) as exposure_rank,
        case when s.left_reps is not null or s.right_reps is not null then case when s.left_reps is not null and s.right_reps is not null then least(s.left_reps,s.right_reps) end else s.reps end as result_reps
      from sets s join blocks b on b.user_id=s.user_id and b.id=s.block_id join days d on d.user_id=b.user_id and d.id=b.day_id
      where s.user_id=${ctx.userId}::uuid and d.date<${date}::date and s.completed_at is not null and s.exercise_key=any(${ctx.sql.array(keys)}::text[])
    ), records as (
      select h.*, row_number() over(partition by exercise_key,load_mode order by
        (case when load_mode='machine_assistance' then 1 else -1 end)*load_value*(case when load_unit='kg' then 2.2046226218 else 1 end),
        result_reps desc,date desc,id desc) as record_rank
      from history h where load_mode in ('external_weight','added_weight','machine_assistance') and load_value>=0 and load_value<'Infinity'::float8 and load_unit in ('lb','kg') and result_reps is not null
    ), memory as (
      select to_jsonb(h) as payload from history h where exposure_rank=1
      union select to_jsonb(r)-'record_rank' from records r where record_rank=1
    ), latest_block as (
      select b.*,d.date from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and b.block_key=${blockKey} and d.date<${date}::date and b.status<>'not_started' order by d.date desc,b.id desc limit 1
    ), baseline as (
      select distinct on (exercise_key) * from history order by exercise_key,date desc,completed_at desc,id desc
    )
    select 'memory'::text as row_kind,payload->>'exercise_key' as group_key,payload from memory
    union all select 'baseline',exercise_key,to_jsonb(baseline) from baseline
    union all select 'previous_block',block_key,to_jsonb(lb) from latest_block lb
    union all select 'previous_set',lb.block_key,to_jsonb(s) from latest_block lb join sets s on s.user_id=lb.user_id and s.block_id=lb.id
    union all select 'previous_activity',lb.block_key,to_jsonb(a) from latest_block lb join activities a on a.user_id=lb.user_id and a.block_id=lb.id
  ` as Array<{ row_kind: string; group_key: string; payload: Row }>;
}

export async function mutateBlock(userId: string, id: string, input: BlockMutationInput, options?: ProductionRepositoryOptions): Promise<TodayResponse> {
  if (input.action === "replace" && !input.replacement?.activityType) throw new Error("A replacement activity type is required.");
  const ctx = context(userId, options);
  let date = "";
  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    const old = await materializeBlockForMutation(tx, id);
    const snapshot = await freezeBlock(tx, old);
    const completionSets = input.action === "complete" && snapshot.slots.some((slot) => slot.countsTowardCompletion && slot.provenance.kind === "replacement")
      ? (await currentEvidence(tx, [id])).filter((row) => row.row_kind === "set").map((row) => setEntry(row.payload)) : [];
    date = textDate(old.date)!;
    const status: BlockStatus = input.action === "complete" && !requiredSessionChangesComplete(snapshot, completionSets) ? "partial" : input.action === "start" ? "in_progress" : input.action === "complete" ? "complete" : input.action === "skip" ? "skipped" : input.action === "replace" ? "replaced" : "partial";
    const now = new Date().toISOString();
    const updated = await query(tx, "mutation")`update blocks set status=${status},note=${input.note ?? old.note},replacement=${input.action === "replace" ? json(input.replacement) : old.replacement == null ? null : json(old.replacement)}::jsonb,started_at=${input.action === "start" ? old.started_at ?? now : old.started_at},completed_at=${terminal.has(status) ? now : null} where user_id=${ctx.userId}::uuid and id=${id} returning id` as Row[];
    if (updated.length !== 1) throw new Error("Block not found.");
  });
  return getToday(userId, date, options);
}

async function freezeBlock(ctx: Context, row: Row): Promise<SessionPrescriptionSnapshot> {
  const existing = parseSessionPrescription(row.session_prescription_json);
  if (existing) return existing;
  const plan = parse<BlockOnePlan>(row.plan_json, blockOnePlan);
  const defaults = preserveLowerIdentity(await resolvedPlan(ctx, plan, textDate(row.date)!), plan, [row.block_key]);
  const resolved = withDayWorkoutSlots(plan, textDate(row.date)!, defaults, parseDayWorkoutPrescription(row.workout_prescription_json));
  const planned = resolved.find((item) => item.block.key === row.block_key)?.block;
  if (!planned) throw new Error("Block is not prescribed for this day.");
  const snapshot = createSessionPrescription(plan, planned);
  await query(ctx, "mutation")`update blocks set session_prescription_json=${json(snapshot)}::jsonb where user_id=${ctx.userId}::uuid and id=${row.id}`;
  return snapshot;
}

export async function writeSet(userId: string, input: SetWriteInput, options?: ProductionRepositoryOptions): Promise<SetWriteResponse> {
  const ctx = context(userId, options);
  let saved: Row | undefined;
  let prescribedRestSeconds: number | null = null;
  let blockId = "";
  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    const reference = input.id ? (await query(tx, "mutation")`select block_id from sets where user_id=${ctx.userId}::uuid and id=${input.id}` as Row[])[0] : undefined;
    if (input.id && !reference) throw new Error("Set not found.");
    blockId = input.blockId ?? reference?.block_id;
    if (!blockId) throw new Error("New sets require blockId, exerciseKey, setNumber, and loadMode.");
    const blockRow = await materializeBlockForMutation(tx, blockId);
    const existing = input.id ? (await query(tx, "mutation")`select * from sets where user_id=${ctx.userId}::uuid and id=${input.id} for update` as Row[])[0] : undefined;
    if (input.id && (!existing || existing.block_id !== blockId)) throw new Error("Set not found in this block.");
    const exerciseKey = input.exerciseKey ?? existing?.exercise_key;
    const setNumber = input.setNumber ?? existing?.set_number;
    const loadMode = input.loadMode ?? existing?.load_mode;
    if (!blockId || !exerciseKey || !setNumber || !loadMode) throw new Error("New sets require blockId, exerciseKey, setNumber, and loadMode.");
    const snapshot = await freezeBlock(tx, blockRow);
    if (existing && (exerciseKey !== existing.exercise_key || setNumber !== existing.set_number)) throw new PrescriptionValidationError("Recorded set identity cannot be changed.");
    const activity = snapshotActivity(snapshot, exerciseKey, Boolean(input.id));
    if (!activity || !["exercise", "skill"].includes(activity.type)) throw new Error("Exercise is not prescribed in this block.");
    prescribedRestSeconds = activity.restSeconds ?? null;
    if (input.loadUnit && !["lb", "kg"].includes(input.loadUnit)) throw new Error("Load unit must be lb or kg.");
    const done = input.completed === true ? new Date().toISOString() : input.completed === false ? null : undefined;
    const previousDetails = parse<Record<string, unknown>>(existing?.details_json, {});
    const mergedDetails = { ...previousDetails, ...input.details };
    if (input.id && ["loadMode", "loadValue", "loadUnit", "bandLabel", "reps", "leftReps", "rightReps", "rir"].some((key) => key in input) && previousDetails.restTimer) mergedDetails.restTimer = previousDetails.restTimer;
    const values = {
      loadValue: input.loadValue !== undefined ? input.loadValue : existing?.load_value ?? null,
      loadUnit: input.loadUnit !== undefined ? input.loadUnit : existing?.load_unit ?? null,
      bandLabel: input.bandLabel !== undefined ? input.bandLabel : existing?.band_label ?? null,
      reps: input.reps !== undefined ? input.reps : existing?.reps ?? null,
      leftReps: input.leftReps !== undefined ? input.leftReps : existing?.left_reps ?? null,
      rightReps: input.rightReps !== undefined ? input.rightReps : existing?.right_reps ?? null,
      rir: input.rir !== undefined ? input.rir : existing?.rir ?? null,
      restSeconds: input.restSeconds !== undefined ? input.restSeconds : existing?.rest_seconds ?? null,
      details: json(mergedDetails),
      completedAt: done === undefined ? existing?.completed_at ?? null : done,
    };
    if ((!input.id || input.completed === true) && ["external_weight", "added_weight", "machine_assistance"].includes(loadMode) && (values.loadValue == null || !values.loadUnit)) throw new Error("Numerical load modes require a load value and unit.");
    if ((!input.id || input.completed === true) && loadMode === "named_band_assistance" && !values.bandLabel?.trim()) throw new Error("Named band assistance requires a nonblank band label.");
    if (input.id) {
      [saved] = await query(tx, "mutation")`update sets set block_id=${blockId},exercise_key=${exerciseKey},set_number=${setNumber},load_mode=${loadMode},load_value=${values.loadValue},load_unit=${values.loadUnit},band_label=${values.bandLabel},reps=${values.reps},left_reps=${values.leftReps},right_reps=${values.rightReps},rir=${values.rir},rest_seconds=${values.restSeconds},details_json=${values.details}::jsonb,completed_at=${values.completedAt} where user_id=${ctx.userId}::uuid and id=${input.id} returning *` as Row[];
    } else {
      [saved] = await query(tx, "mutation")`insert into sets (user_id,block_id,exercise_key,set_number,load_mode,load_value,load_unit,band_label,reps,left_reps,right_reps,rir,rest_seconds,details_json,completed_at) values (${ctx.userId}::uuid,${blockId},${exerciseKey},${setNumber},${loadMode},${values.loadValue},${values.loadUnit},${values.bandLabel},${values.reps},${values.leftReps},${values.rightReps},${values.rir},${values.restSeconds},${values.details}::jsonb,${values.completedAt}) on conflict (user_id,block_id,exercise_key,set_number) do update set load_mode=excluded.load_mode,load_value=excluded.load_value,load_unit=excluded.load_unit,band_label=excluded.band_label,reps=excluded.reps,left_reps=excluded.left_reps,right_reps=excluded.right_reps,rir=excluded.rir,rest_seconds=excluded.rest_seconds,details_json=excluded.details_json,completed_at=excluded.completed_at returning *` as Row[];
    }
    if (!saved) throw new Error("Set could not be saved.");
  });
  return { set: setEntry(saved!), prescribedRestSeconds };
}

export async function writeActivity(userId: string, input: ActivityWriteInput, options?: ProductionRepositoryOptions): Promise<ActivityWriteResponse> {
  const ctx = context(userId, options);
  let saved: Row | undefined;
  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    const blockRow = await materializeBlockForMutation(tx, input.blockId);
    const snapshot = await freezeBlock(tx, blockRow);
    if (!snapshotActivity(snapshot, input.activityKey, Boolean(input.id))) throw new Error("Activity is not prescribed in this block.");
    const done = input.completed === true || input.status === "complete" ? new Date().toISOString() : input.completed === false ? null : undefined;
    if (input.id) {
      const [current] = await query(tx, "mutation")`select * from activities where user_id=${ctx.userId}::uuid and id=${input.id}` as Row[];
      if (!current || current.block_id !== input.blockId) throw new Error("Activity not found in this block.");
      if (current.activity_key !== input.activityKey) throw new PrescriptionValidationError("Recorded activity identity cannot be changed.");
      [saved] = await query(tx, "mutation")`update activities set activity_key=${input.activityKey},status=${input.status},duration_seconds=${input.durationSeconds === undefined ? current.duration_seconds : input.durationSeconds},details_json=${input.details === undefined ? json(current.details_json) : json(input.details)}::jsonb,completed_at=${done === undefined ? current.completed_at : done} where user_id=${ctx.userId}::uuid and id=${input.id} returning *` as Row[];
    } else {
      [saved] = await query(tx, "mutation")`insert into activities (user_id,block_id,activity_key,status,duration_seconds,details_json,completed_at) values (${ctx.userId}::uuid,${input.blockId},${input.activityKey},${input.status},${input.durationSeconds ?? null},${json(input.details)}::jsonb,${done ?? null}) on conflict (user_id,block_id,activity_key) do update set status=excluded.status,duration_seconds=excluded.duration_seconds,details_json=excluded.details_json,completed_at=excluded.completed_at returning *` as Row[];
    }
    if (!saved) throw new Error("Activity could not be saved.");
  });
  return { activity: activityEntry(saved!) };
}

export async function modifyPrescription(userId: string, id: string, input: SessionPrescriptionInput, options?: ProductionRepositoryOptions): Promise<SessionPrescriptionResponse> {
  const ctx = context(userId, options);
  return ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    const row = await materializeBlockForMutation(tx, id);
    if (row.status !== "in_progress") throw new PrescriptionValidationError("Only an in-progress workout can be changed.");
    if (Number(row.prescription_revision) !== input.expectedRevision) throw new WorkoutConflictError();
    const snapshot = await freezeBlock(tx, row);
    const evidence = await currentEvidence(tx, [id]);
    const actual = { sets: evidence.filter((item) => item.row_kind === "set").map((item) => setEntry(item.payload)), activities: evidence.filter((item) => item.row_kind === "activity").map((item) => activityEntry(item.payload)) };
    const next = applySessionOperation(snapshot, input, programExerciseLibrary(parse(row.plan_json, blockOnePlan)), actual);
    const [saved] = await query(tx, "mutation")`update blocks set session_prescription_json=${json(next)}::jsonb,prescription_revision=prescription_revision+1 where user_id=${ctx.userId}::uuid and id=${id} and prescription_revision=${input.expectedRevision} returning prescription_revision` as Row[];
    if (!saved) throw new WorkoutConflictError();
    return { prescription: next, prescriptionRevision: Number(saved.prescription_revision) };
  });
}

export async function getWeekSchedule(userId: string, weekStart: string, options?: ProductionRepositoryOptions): Promise<WeekScheduleResponse> {
  const ctx = context(userId, options);
  const plan = await activePlan(ctx);
  assertProgramWeek(plan, weekStart);
  const [state, blocks] = await Promise.all([readMapping(ctx, plan, weekStart), weekBlockState(ctx, plan, weekStart)]);
  return assembleWeekSchedule(plan, weekStart, state, planToday(plan), blocks.rows, blocks.resolve, datesOnAnotherPlan(plan, weekStart, blocks.dayPrograms, plan.id), blocks.queue);
}

function assertSwapDates(plan: BlockOnePlan, input: Extract<WeekAdjustmentInput, { action: "swap" }>, today: string) {
  assertIsoDate(input.fromDate);
  assertIsoDate(input.toDate);
  if (input.fromDate === input.toDate) throw new Error("Choose two different dates to swap.");
  if (weekStartForDate(plan, input.fromDate) !== input.weekStart || weekStartForDate(plan, input.toDate) !== input.weekStart) throw new Error("Both dates must be in the selected program week.");
  if (input.fromDate <= today || input.toDate <= today) throw new Error("Only future training can be swapped.");
  const allowed = new Set(movableDates(input.weekStart, plan));
  if (!allowed.has(input.fromDate) || !allowed.has(input.toDate)) throw new Error("That day is fixed and cannot be swapped.");
}

async function lockBundleRows(ctx: Context, rows: WeekBlockState[]): Promise<WeekBlockState[]> {
  const ids = rows.map((row) => String(row.id)).sort();
  if (!ids.length) return [];
  const locked = await query(ctx, "mutation")`select b.*,d.date from blocks b join days d on d.user_id=b.user_id and d.id=b.day_id where b.user_id=${ctx.userId}::uuid and b.id=any(${ctx.sql.array(ids)}::text[]) order by b.id for update of b` as Row[];
  if (locked.length !== ids.length) throw new Error("The week changed while saving.");
  const evidence = await currentEvidence(ctx, ids);
  const setBlocks = new Set(evidence.filter((item) => item.row_kind === "set").map((item) => item.group_key));
  const activityBlocks = new Set(evidence.filter((item) => item.row_kind === "activity").map((item) => item.group_key));
  return locked.map((row) => ({ ...row, date: textDate(row.date)!, has_sets: setBlocks.has(String(row.id)), has_activities: activityBlocks.has(String(row.id)) }));
}

async function deleteLockedRows(ctx: Context, rows: WeekBlockState[]): Promise<void> {
  for (const row of rows) {
    const deleted = await query(ctx, "mutation")`delete from blocks where user_id=${ctx.userId}::uuid and id=${row.id} returning id` as Row[];
    if (deleted.length !== 1) throw new Error("The week changed while saving.");
  }
}

async function lockDayWorkoutEdits(ctx: Context, planId: string, dates: [string, string], otherPlanMessage: string): Promise<void> {
  for (const date of dates) {
    await query(ctx, "mutation")`
      insert into days (user_id,id,date,program_id)
      values (${ctx.userId}::uuid,${`day_${date}`},${date}::date,${planId})
      on conflict (user_id,date) do nothing
    `;
  }
  const locked = await query(ctx, "mutation")`
    select date,program_id,workout_prescription_json
    from days
    where user_id=${ctx.userId}::uuid and date=any(${ctx.sql.array(dates)}::date[])
    order by date
    for update
  ` as Row[];
  if (locked.length !== dates.length) throw new Error("The week changed while saving.");
  // A day kept on another plan by a revision cannot take this plan's workouts.
  if (locked.some((row) => String(row.program_id) !== planId)) throw new Error(otherPlanMessage);
  if (locked.some((row) => row.workout_prescription_json != null)) {
    throw new Error("One of these days has a one-day workout edit. Restore it before adjusting the week.");
  }
}

export async function adjustWeek(userId: string, input: WeekAdjustmentInput, options?: ProductionRepositoryOptions): Promise<WeekAdjustmentResponse> {
  const ctx = context(userId, options);
  const plan = await activePlan(ctx);
  if (isQueuePlan(plan)) throw new Error(QUEUE_PLAN_SWAP);
  const today = planToday(plan);
  assertProgramWeek(plan, input.weekStart);
  let changedDates: [string, string] | null = null;

  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    await query(tx, "mutation")`insert into week_adjustments (user_id,program_id,week_start,mapping_json,revision,updated_at) values (${ctx.userId}::uuid,${plan.id},${input.weekStart}::date,'{}'::jsonb,0,now()) on conflict do nothing`;
    const [week] = await query(tx, "week-state")`select mapping_json,previous_mapping_json,revision from week_adjustments where user_id=${ctx.userId}::uuid and program_id=${plan.id} and week_start=${input.weekStart}::date for update` as Row[];
    const state = weekStateFromRow(week, input.weekStart, plan);
    if (state.revision !== input.expectedRevision) throw new StaleWeekError();

    const snapshot = await weekBlockState(tx, plan, input.weekStart);
    let next: WeekMapping;
    let previous: WeekMapping | null;
    let candidateRows: WeekBlockState[];

    if (input.action === "swap") {
      assertSwapDates(plan, input, today);
      changedDates = [input.fromDate, input.toDate];
      candidateRows = [
        ...bundleRowsFromState(plan, snapshot.rows, input.fromDate, state.mapping, snapshot.resolve),
        ...bundleRowsFromState(plan, snapshot.rows, input.toDate, state.mapping, snapshot.resolve),
      ];
      const expanded = expandedMapping(input.weekStart, state.mapping, plan);
      for (const date of changedDates) {
        const origin = expanded[date];
        if (rotationForDay(plan, calendarDayName(origin.originDate)) && !origin.lowerVariant) expanded[date] = { ...origin, lowerVariant: pinnedLowerVariant(plan, origin.originDate) ?? snapshot.resolve(origin.originDate) ?? undefined };
      }
      previous = compactMapping(input.weekStart, expanded, plan);
      [expanded[input.fromDate], expanded[input.toDate]] = [expanded[input.toDate], expanded[input.fromDate]];
      next = compactMapping(input.weekStart, expanded, plan);
    } else {
      if (!state.previous) throw new Error("There is no swap available to undo.");
      changedDates = mappingChangedDates(input.weekStart, state.mapping, state.previous, plan);
      if (changedDates.some((date) => date <= today)) throw new Error("Undo is no longer available because a date has passed.");
      candidateRows = changedDates.flatMap((date) => bundleRowsFromState(plan, snapshot.rows, date, state.mapping, snapshot.resolve));
      next = state.previous;
      previous = null;
    }

    await lockDayWorkoutEdits(tx, plan.id, changedDates, input.action === "undo" ? OTHER_PLAN_UNDO : OTHER_PLAN_SWAP);
    const locked = await lockBundleRows(tx, candidateRows);
    if (!locked.every(pristine)) {
      if (input.action === "undo") throw new Error("Undo is no longer available because training started or was recorded.");
      throw new Error("One of these days is no longer available. Choose again.");
    }

    await deleteLockedRows(tx, locked);
    const updated = await query(tx, "mutation")`update week_adjustments set mapping_json=${json(next)}::jsonb,previous_mapping_json=${previous ? json(previous) : null}::jsonb,revision=revision+1,updated_at=now() where user_id=${ctx.userId}::uuid and program_id=${plan.id} and week_start=${input.weekStart}::date and revision=${state.revision} returning revision` as Row[];
    if (updated.length !== 1) throw new StaleWeekError();
    for (const date of changedDates) await reconcileDay(tx, plan, date, next);
  });

  if (!changedDates) throw new Error("Week adjustment failed.");
  return { schedule: await getWeekSchedule(userId, input.weekStart, options), changedDates };
}

export async function getHistory(userId: string, options: { limit?: number; offset?: number; date?: string } = {}, repository?: ProductionRepositoryOptions): Promise<HistoryResponse> {
  const ctx = context(userId, repository);
  if (options.date) {
    assertIsoDate(options.date);
    const projection = await readBulkProjection(ctx, [options.date]);
    if (!projection.days.has(options.date)) return { days: [], nextOffset: null };
    return { days: await hydrateProjectionDates(ctx, projection, [options.date]), nextOffset: null };
  }
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 100);
  const offset = Math.max(options.offset ?? 0, 0);
  const rows = await query(ctx, "history")`select d.date from days d where d.user_id=${ctx.userId}::uuid and (d.note is not null or exists(select 1 from blocks b where b.user_id=d.user_id and b.day_id=d.id and (b.status <> 'not_started' or b.started_at is not null or b.completed_at is not null or b.replacement is not null or b.note is not null or exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id) or exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id)))) order by d.date desc offset ${offset} limit ${limit + 1}` as Row[];
  const dates = rows.slice(0, limit).map((row) => textDate(row.date)!).filter(Boolean);
  if (!dates.length) return { days: [], nextOffset: null };
  const projection = await readBulkProjection(ctx, dates);
  return {
    days: await hydrateProjectionDates(ctx, projection, dates),
    nextOffset: rows.length > limit ? offset + limit : null,
  };
}

export async function getWeeklyReport(userId: string, from: string, to: string, repository?: ProductionRepositoryOptions): Promise<WeeklyReportResponse> {
  assertIsoDate(from);
  assertIsoDate(to);
  const count = calendarDaysBetween(from, to);
  if (count < 0 || count > 13) throw new Error("Weekly report range must be 1 to 14 days.");
  const ctx = context(userId, repository);
  const requestedDates = Array.from({ length: count + 1 }, (_, index) => addCalendarDays(from, index));
  const projection = await readBulkProjection(ctx, requestedDates);
  const plan = projection.plan ?? projectionPlanForDate(projection, requestedDates.find((date) => projection.days.has(date)) ?? from);
  const dates = requestedDates.filter((date) => projection.days.has(date) || Boolean(projection.plan && date >= plan.startsOn));
  const sessions = (await hydrateProjectionDates(ctx, projection, dates)).map((session) => {
    const sessionPlan = projectionPlanForDate(projection, session.date);
    return { ...session, blocks: session.blocks.filter((block) => !isOpenQueuePreview(sessionPlan, session.date, planToday(sessionPlan), block)) };
  });
  const requiredSummary: WeeklyReportResponse["requiredSummary"] = { not_started: 0, in_progress: 0, complete: 0, partial: 0, skipped: 0, replaced: 0, total: 0 };
  const missingCalibrationFields: WeeklyReportResponse["missingCalibrationFields"] = [];
  const symptomNotes: WeeklyReportResponse["symptomNotes"] = [];
  for (const session of sessions) for (const block of session.blocks) {
    if (block.required) { requiredSummary[block.status] += 1; requiredSummary.total += 1; }
    for (const entry of block.actual.sets.filter((item) => item.completedAt)) {
      const prescription = block.prescription.activities.find((item) => item.key === entry.exerciseKey);
      const fields: string[] = [];
      if (prescription?.rir && entry.rir == null) fields.push("rir");
      if (entry.restSeconds == null) fields.push("restSeconds");
      if (["added_weight", "external_weight", "machine_assistance"].includes(entry.loadMode) && entry.loadValue == null) fields.push("loadValue");
      if (entry.loadMode === "named_band_assistance" && !entry.bandLabel) fields.push("bandLabel");
      if (fields.length) missingCalibrationFields.push({ date: session.date, blockId: block.id, exerciseKey: entry.exerciseKey, setNumber: entry.setNumber, fields });
    }
    for (const entry of block.actual.activities) {
      const prescription = block.prescription.activities.find((item) => item.key === entry.activityKey);
      if (prescription?.type !== "check_in") continue;
      symptomNotes.push({ date: session.date, timing: String(entry.details.timing ?? prescription.details?.timing ?? entry.activityKey), severity: typeof entry.details.severity === "number" ? entry.details.severity : null, note: typeof entry.details.note === "string" ? entry.details.note : null });
    }
  }
  return { range: { from, to }, program: programSummary(sessions[0] ? projectionPlanForDate(projection, sessions[0].date) : plan, sessions[0]?.date ?? (to < plan.startsOn ? plan.startsOn : to)), requiredSummary, sessions, missingCalibrationFields, symptomNotes };
}

/**
 * Saves a plan for this profile and makes it the active one. Days from the
 * release cut-off on (the later of the plan's start and today) that hold no
 * recorded work, note or one-day edit are released so they follow the new
 * plan; every other stored day keeps the plan it was trained under.
 */
export async function publishProgram(userId: string, input: unknown, options?: ProductionRepositoryOptions) {
  const plan = validatePlan(input);
  const planJson = JSON.stringify(plan);
  const ctx = context(userId, options);
  await ctx.root.begin(async (transaction) => {
    const tx = inTransaction(ctx, transaction);
    await query(tx, "mutation")`select pg_advisory_xact_lock(hashtext('training-log:publish:' || ${ctx.userId}::text))`;
    const [existing] = await query(tx, "mutation")`select plan_json from programs where user_id=${ctx.userId}::uuid and id=${plan.id} for update` as Row[];
    // Rows written by either driver (a JSON object, or a JSON string scalar) compare by content, ignoring key order.
    if (existing && !isDeepStrictEqual(parse(existing.plan_json, null), JSON.parse(planJson))) throw new PlanConflictError(plan.id);
    if (!existing) {
      // `::text::jsonb` stores an object with both drivers; a bare `::jsonb` parameter becomes a string scalar under postgres.js.
      await query(tx, "mutation")`insert into programs (user_id,id,name,version,starts_on,plan_json,active) values (${ctx.userId}::uuid,${plan.id},${plan.name},${plan.version},${plan.startsOn}::date,${planJson}::text::jsonb,false)`;
    }
    const [previous] = await query(tx, "mutation")`select (case when jsonb_typeof(plan_json)='string' then (plan_json #>> '{}')::jsonb else plan_json end) ->> 'timezone' as timezone from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1` as Row[];
    const cutoff = releaseCutoff(plan, previous ? { timezone: previous.timezone ?? undefined } : null);
    await releaseUntouchedDays(tx, plan.id, cutoff);
    await query(tx, "mutation")`update programs set active=false where user_id=${ctx.userId}::uuid and active and id <> ${plan.id}`;
    await query(tx, "mutation")`update programs set active=true where user_id=${ctx.userId}::uuid and id=${plan.id} and not active`;
  });
  return getProgram(userId, options);
}

/**
 * Deletes stored days from `cutoff` on that belong to another plan and hold
 * nothing recorded. The candidate days and their blocks are locked first, in
 * their own statements, so a start, set, note or edit committed by another
 * request is either visible to the check below or waits for this transaction.
 */
async function releaseUntouchedDays(ctx: Context, planId: string, cutoff: string): Promise<void> {
  const candidates = await query(ctx, "mutation")`select id from days where user_id=${ctx.userId}::uuid and date >= ${cutoff}::date and program_id <> ${planId} order by id for update` as Row[];
  if (!candidates.length) return;
  const dayIds = candidates.map((row) => String(row.id));
  await query(ctx, "mutation")`select id from blocks where user_id=${ctx.userId}::uuid and day_id=any(${ctx.sql.array(dayIds)}::text[]) order by id for update`;
  await query(ctx, "mutation")`
    with releasable as (
      select d.id from days d
      where d.user_id=${ctx.userId}::uuid and d.id=any(${ctx.sql.array(dayIds)}::text[]) and d.program_id <> ${planId} and d.note is null
        and d.workout_prescription_json is null and d.workout_prescription_revision = 0
        and not exists (
          select 1 from blocks b where b.user_id=d.user_id and b.day_id=d.id and (
            b.status <> 'not_started' or b.replacement is not null or b.started_at is not null
            or b.completed_at is not null or b.note is not null or b.session_prescription_json is not null
            or b.prescription_revision <> 0
            or exists(select 1 from sets s where s.user_id=b.user_id and s.block_id=b.id)
            or exists(select 1 from activities a where a.user_id=b.user_id and a.block_id=b.id)
          )
        )
    ), released_blocks as (
      delete from blocks b using releasable r where b.user_id=${ctx.userId}::uuid and b.day_id=r.id returning b.id
    )
    delete from days d using releasable r
    where d.user_id=${ctx.userId}::uuid and d.id=r.id and (select count(*) from released_blocks) >= 0
  `;
}

/**
 * Read-only: the active plan's time zone, or Chicago when there is no plan or
 * it names none. One query. Pages pass it to the browser, which takes today
 * from its own clock in this zone.
 */
export async function getPlanTimeZone(userId: string, options?: ProductionRepositoryOptions): Promise<string> {
  const ctx = context(userId, options);
  const [row] = await query(ctx, "program")`select (case when jsonb_typeof(plan_json)='string' then (plan_json #>> '{}')::jsonb else plan_json end) ->> 'timezone' as timezone from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1` as Row[];
  return typeof row?.timezone === "string" && row.timezone ? row.timezone : DEFAULT_TIME_ZONE;
}

/** Read-only: today's date in the active plan's time zone, for MCP tools given no date. One query. */
export async function getTodayDate(userId: string, options?: ProductionRepositoryOptions): Promise<string> {
  // The real clock, not the TRAINING_LOG_TEST_TODAY pin: this is the date a person's device shows.
  return planToday({ timezone: await getPlanTimeZone(userId, options) }, new Date());
}

export async function getProgram(userId: string, options?: ProductionRepositoryOptions) {
  const program = await activePlan(context(userId, options));
  const rotations = planRotations(program).map((rotation) => ({ day: rotation.day, variants: rotation.variants }));
  return { program, lowerVariants: rotations.flatMap((rotation) => rotation.variants), rotations };
}

export async function getExport(userId: string, options?: ProductionRepositoryOptions) {
  const ctx = context(userId, options);
  const [programRows, dayRows, blockRows, setRows, activityRows, adjustmentRows] = await Promise.all([
    query(ctx, "export")`select * from programs where user_id=${ctx.userId}::uuid`,
    query(ctx, "export")`select * from days where user_id=${ctx.userId}::uuid order by date`,
    query(ctx, "export")`select * from blocks where user_id=${ctx.userId}::uuid`,
    query(ctx, "export")`select * from sets where user_id=${ctx.userId}::uuid order by id`,
    query(ctx, "export")`select * from activities where user_id=${ctx.userId}::uuid order by id`,
    query(ctx, "export")`select * from week_adjustments where user_id=${ctx.userId}::uuid order by week_start`,
  ]) as Row[][];
  const dayById = new Map(dayRows.map((day) => [String(day.id), day]));
  const blocksByDay = new Map<string, Row[]>();
  const setsByBlock = new Map<string, Row[]>();
  const activitiesByBlock = new Map<string, Row[]>();
  const mappingsByWeek = new Map<string, WeekMapping>();
  const plansById = new Map(programRows.map((row) => [String(row.id), parse<BlockOnePlan>(row.plan_json, blockOnePlan)]));
  const completions: RotationCompletion[] = [];
  for (const block of blockRows) {
    pushMap(blocksByDay, String(block.day_id), block);
    const day = dayById.get(String(block.day_id));
    if (day && block.status === "complete") completions.push({ date: textDate(day.date)!, blockKey: String(block.block_key) });
  }
  for (const row of setRows) pushMap(setsByBlock, String(row.block_id), row);
  for (const row of activityRows) pushMap(activitiesByBlock, String(row.block_id), row);
  for (const row of adjustmentRows) {
    const weekStart = textDate(row.week_start)!;
    mappingsByWeek.set(`${row.program_id}:${weekStart}`, parseWeekMapping(parse(row.mapping_json, null), weekStart, plansById.get(String(row.program_id))));
  }
  const exportedDays = [];
  for (const day of dayRows) {
    const date = textDate(day.date)!;
    const plan = plansById.get(String(day.program_id));
    if (!plan) throw new Error("The stored workout program is unavailable.");
    const weekStart = weekStartForDate(plan, date);
    const mapping = mappingsByWeek.get(`${plan.id}:${weekStart}`) ?? {};
    const origin = movableDates(weekStart, plan).includes(date) ? originForDate(weekStart, date, mapping, plan) : null;
    const lowerDate = origin?.originDate ?? date;
    const lower = origin?.lowerVariant ?? pinnedLowerVariant(plan, lowerDate) ?? rotationVariantBefore(plan, lowerDate, completions);
    const dayBlocks = blocksByDay.get(String(day.id)) ?? [];
    const queue = isQueuePlan(plan) ? { today: planToday(plan), storedKeys: heldKeys(dayBlocks, day.workout_prescription_json), completions } : undefined;
    const defaults = preserveLowerIdentity(resolvedBlocksForDate(weekStart, date, mapping, lower, plan, queue), plan, dayBlocks.map((row) => String(row.block_key)));
    const dayWorkoutPrescription = parseDayWorkoutPrescription(day.workout_prescription_json);
    const resolved = withDayWorkoutSlots(plan, date, defaults, dayWorkoutPrescription);
    const exportedBlocks = (blocksByDay.get(String(day.id)) ?? []).map((block) => {
      const item = resolved.find((candidate) => candidate.block.key === block.block_key);
      if (!item) throw new Error(`Block ${block.block_key} is not prescribed for ${date}.`);
      return {
        ...block,
        replacement: parse(block.replacement, null),
        sessionPrescription: parseSessionPrescription(block.session_prescription_json),
        prescriptionRevision: Number(block.prescription_revision ?? 0),
        daySlotId: item.daySlotId,
        dayProvenance: item.dayProvenance,
        schedule: { role: item.role, plannedDate: item.plannedDate, scheduledDate: date, adjusted: item.plannedDate !== date },
        sets: (setsByBlock.get(String(block.id)) ?? []).map(setEntry),
        activities: (activitiesByBlock.get(String(block.id)) ?? []).map(activityEntry),
      };
    });
    exportedDays.push({
      ...day,
      date,
      workoutPrescription: dayWorkoutPrescription,
      workoutPrescriptionRevision: Number(day.workout_prescription_revision ?? 0),
      workout_prescription_json: undefined,
      workout_prescription_revision: undefined,
      blocks: exportedBlocks,
    });
  }
  return {
    exportedAt: new Date().toISOString(),
    programs: programRows.map((row) => ({ ...row, starts_on: textDate(row.starts_on), plan: parse(row.plan_json, {}), planJson: undefined })),
    days: exportedDays,
    weekAdjustments: adjustmentRows.map((row) => {
      const weekStart = textDate(row.week_start)!;
      const plan = plansById.get(String(row.program_id));
      return { programId: row.program_id, weekStart, mapping: parseWeekMapping(parse(row.mapping_json, null), weekStart, plan), previousMapping: row.previous_mapping_json == null ? null : parseWeekMapping(parse(row.previous_mapping_json, null), weekStart, plan), revision: Number(row.revision), updatedAt: iso(row.updated_at) };
    }),
  };
}



export const productionDataTesting={assembleBlocks,assembleWeekSchedule};
