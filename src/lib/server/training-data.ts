import { and, asc, desc, eq, gte, lt, lte, sql } from "drizzle-orm";

import { blockOnePlan, lowerABlock, lowerBBlock, planForDay, type BlockOnePlan, type PlanBlock } from "@/data/block-1";
import { getDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { activities, blocks, days, programs, sets, type ActivityRow, type BlockRow, type SetRow } from "@/db/schema";
import { seed } from "@/db/seed";
import type {
  ActivityEntry,
  ActivityWriteInput,
  ActivityWriteResponse,
  BlockMutationInput,
  BlockStatus,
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
} from "@/lib/contracts";

const terminalStatuses = new Set<BlockStatus>(["complete", "partial", "skipped", "replaced"]);
let runtimeReady = false;

function readyDb(db?: TrainingDatabase): TrainingDatabase {
  if (db) return db;
  const runtime = getDatabase();
  if (!runtimeReady) {
    migrate(runtime);
    seed(runtime);
    runtimeReady = true;
  }
  return runtime;
}

function parseJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function dayName(date: string): string {
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return names[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

function addDays(date: string, count: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + count);
  return value.toISOString().slice(0, 10);
}

export function assertDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new Error("Date must use YYYY-MM-DD.");
  }
}

function activePlan(db: TrainingDatabase): BlockOnePlan {
  const row = db.select().from(programs).where(eq(programs.active, true)).get();
  if (!row) throw new Error("No active training program. Run pnpm db:init.");
  return parseJson<BlockOnePlan>(row.planJson, blockOnePlan);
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

function lowerKeyForDate(db: TrainingDatabase, date: string): "lower_a" | "lower_b" {
  const completed = db
    .select({ count: sql<number>`count(*)` })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(and(lt(days.date, date), eq(blocks.status, "complete"), sql`${blocks.blockKey} in ('lower_a', 'lower_b')`))
    .get()?.count ?? 0;
  return Number(completed) % 2 === 0 ? "lower_a" : "lower_b";
}

function ensureDay(db: TrainingDatabase, date: string): { id: string; plan: BlockOnePlan; plannedBlocks: PlanBlock[] } {
  assertDate(date);
  const plan = activePlan(db);
  const offset = daysBetween(plan.startsOn, date);
  if (offset < 0 || offset >= plan.totalWeeks * 7) throw new Error("Date is outside the active Block 1 range.");

  const id = `day_${date}`;
  db.insert(days).values({ id, date, programId: plan.id }).onConflictDoNothing().run();

  let lowerKey = lowerKeyForDate(db, date);
  if (dayName(date) === "Sunday") {
    const existingLower = db.select().from(blocks).where(and(eq(blocks.dayId, id), sql`${blocks.blockKey} in ('lower_a', 'lower_b')`)).get();
    if (existingLower && existingLower.blockKey !== lowerKey) {
      const hasEvidence = db.select({ count: sql<number>`count(*)` }).from(sets).where(eq(sets.blockId, existingLower.id)).get()?.count
        || db.select({ count: sql<number>`count(*)` }).from(activities).where(eq(activities.blockId, existingLower.id)).get()?.count;
      if (existingLower.status === "not_started" && !hasEvidence) db.delete(blocks).where(eq(blocks.id, existingLower.id)).run();
      else lowerKey = existingLower.blockKey as "lower_a" | "lower_b";
    }
  }
  const plannedBlocks = planForDay(dayName(date), lowerKey);
  for (const planned of plannedBlocks) {
    const blockId = `${date}_${planned.key}`;
    db.insert(blocks)
      .values({ id: blockId, dayId: id, blockKey: planned.key, status: "not_started" })
      .onConflictDoNothing()
      .run();
  }
  return { id, plan, plannedBlocks };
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

function findPlanBlock(plan: BlockOnePlan, date: string, blockKey: string): PlanBlock {
  const lowerKey = blockKey === "lower_b" ? "lower_b" : "lower_a";
  const planned = planForDay(dayName(date), lowerKey).find((item) => item.key === blockKey);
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

function hydrateBlock(db: TrainingDatabase, plan: BlockOnePlan, date: string, row: BlockRow): TrainingBlock {
  const planned = findPlanBlock(plan, date, row.blockKey);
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
    prescription: { activities: planned.activities.map((activity) => ({ ...activity, baseline: resolvedBaseline(db, date, activity) })) },
    actual: {
      sets: db.select().from(sets).where(eq(sets.blockId, row.id)).orderBy(asc(sets.id)).all().map(setEntry),
      activities: db.select().from(activities).where(eq(activities.blockId, row.id)).orderBy(asc(activities.id)).all().map(activityEntry),
    },
    previousPerformance: previousPerformance(db, row, date),
  };
}

function allBlocksForDate(db: TrainingDatabase, plan: BlockOnePlan, date: string): TrainingBlock[] {
  const rows = db
    .select({ block: blocks })
    .from(blocks)
    .innerJoin(days, eq(days.id, blocks.dayId))
    .where(eq(days.date, date))
    .all();
  const order = planForDay(dayName(date), rows.some((r) => r.block.blockKey === "lower_b") ? "lower_b" : "lower_a").map((b) => b.key);
  return rows.map((r) => hydrateBlock(db, plan, date, r.block)).sort((a, b) => order.indexOf(a.blockKey) - order.indexOf(b.blockKey));
}

export function getToday(date: string, suppliedDb?: TrainingDatabase): TodayResponse {
  const db = readyDb(suppliedDb);
  const ensured = ensureDay(db, date);
  const hydrated = allBlocksForDate(db, ensured.plan, date);
  const completedBlocks = hydrated.filter((block) => terminalStatuses.has(block.status));
  const open = hydrated.filter((block) => !terminalStatuses.has(block.status));
  const active = open.find((block) => block.status === "in_progress");
  const nextMain = active ?? open.find((block) => block.category === "main") ?? open.find((block) => block.required) ?? null;
  const required = hydrated.filter((block) => block.required);
  return {
    date,
    dayId: ensured.id,
    dayName: dayName(date),
    program: programSummary(ensured.plan, date),
    progress: {
      requiredCompleted: required.filter((block) => block.status === "complete" || block.status === "replaced").length,
      requiredTotal: required.length,
    },
    mainBlock: nextMain,
    laterBlocks: open.filter((block) => block.id !== nextMain?.id && block.category !== "optional"),
    optionalBlocks: open.filter((block) => block.id !== nextMain?.id && block.category === "optional"),
    completedBlocks,
  };
}

export function getBlock(blockId: string, suppliedDb?: TrainingDatabase): { block: TrainingBlock; date: string; program: ProgramSummary } {
  const db = readyDb(suppliedDb);
  const found = db.select({ block: blocks, date: days.date }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId)).where(eq(blocks.id, blockId)).get();
  if (!found) throw new Error("Block not found.");
  const plan = activePlan(db);
  return { block: hydrateBlock(db, plan, found.date, found.block), date: found.date, program: programSummary(plan, found.date) };
}

export function mutateBlock(blockId: string, input: BlockMutationInput, suppliedDb?: TrainingDatabase): TodayResponse {
  const db = readyDb(suppliedDb);
  const found = db.select({ block: blocks, date: days.date }).from(blocks).innerJoin(days, eq(days.id, blocks.dayId)).where(eq(blocks.id, blockId)).get();
  if (!found) throw new Error("Block not found.");
  if (input.action === "replace" && !input.replacement?.activityType) throw new Error("A replacement activity type is required.");
  const now = new Date().toISOString();
  const status: BlockStatus = input.action === "start"
    ? "in_progress"
    : input.action === "complete"
      ? "complete"
      : input.action === "skip"
        ? "skipped"
        : input.action === "replace"
          ? "replaced"
          : "partial";
  db.update(blocks)
    .set({
      status,
      note: input.note ?? found.block.note,
      replacement: input.action === "replace" ? JSON.stringify(input.replacement) : found.block.replacement,
      startedAt: input.action === "start" ? found.block.startedAt ?? now : found.block.startedAt,
      completedAt: terminalStatuses.has(status) ? now : null,
    })
    .where(eq(blocks.id, blockId))
    .run();
  return getToday(found.date, db);
}

function planActivityForBlock(db: TrainingDatabase, blockId: string, activityKey: string) {
  const found = getBlock(blockId, db);
  return found.block.prescription.activities.find((activity) => activity.key === activityKey);
}

export function writeSet(input: SetWriteInput, suppliedDb?: TrainingDatabase): SetWriteResponse {
  const db = readyDb(suppliedDb);
  const existing = input.id ? db.select().from(sets).where(eq(sets.id, input.id)).get() : undefined;
  if (input.id && !existing) throw new Error("Set not found.");
  const blockId = input.blockId ?? existing?.blockId;
  const exerciseKey = input.exerciseKey ?? existing?.exerciseKey;
  const setNumber = input.setNumber ?? existing?.setNumber;
  const loadMode = input.loadMode ?? existing?.loadMode as SetEntry["loadMode"] | undefined;
  if (!blockId || !exerciseKey || !setNumber || !loadMode) throw new Error("New sets require blockId, exerciseKey, setNumber, and loadMode.");
  if (input.blockId && existing && existing.blockId !== input.blockId) throw new Error("Set not found in this block.");
  const prescription = planActivityForBlock(db, blockId, exerciseKey);
  if (!prescription || !["exercise", "skill"].includes(prescription.type)) throw new Error("Exercise is not prescribed in this block.");
  if (input.loadUnit && !["lb", "kg"].includes(input.loadUnit)) throw new Error("Load unit must be lb or kg.");
  const completedAt = input.completed === true ? new Date().toISOString() : input.completed === false ? null : undefined;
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
    detailsJson: input.details !== undefined ? JSON.stringify(input.details) : existing?.detailsJson ?? "{}",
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
  return { set: setEntry(row), prescribedRestSeconds: prescription.restSeconds ?? null, block: getBlock(blockId, db).block };
}

export function writeActivity(input: ActivityWriteInput, suppliedDb?: TrainingDatabase): ActivityWriteResponse {
  const db = readyDb(suppliedDb);
  if (!planActivityForBlock(db, input.blockId, input.activityKey)) throw new Error("Activity is not prescribed in this block.");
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
    db.update(activities).set(values).where(eq(activities.id, input.id)).run();
    row = db.select().from(activities).where(eq(activities.id, input.id)).get();
  } else {
    db.insert(activities).values(values).onConflictDoUpdate({ target: [activities.blockId, activities.activityKey], set: values }).run();
    row = db.select().from(activities).where(and(eq(activities.blockId, input.blockId), eq(activities.activityKey, input.activityKey))).get();
  }
  if (!row) throw new Error("Activity could not be saved.");
  return { activity: activityEntry(row), block: getBlock(input.blockId, db).block };
}

function historyDay(db: TrainingDatabase, date: string): HistoryDay {
  const plan = activePlan(db);
  ensureDay(db, date);
  return { date, dayName: dayName(date), programWeek: programSummary(plan, date).weekNumber, blocks: allBlocksForDate(db, plan, date) };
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
    return { days: [historyDay(db, options.date)], nextOffset: null };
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
  const plan = activePlan(db);
  const programEndsOn = addDays(plan.startsOn, plan.totalWeeks * 7 - 1);
  const requestedDates = Array.from({ length: count + 1 }, (_, index) => addDays(from, index));
  const sessions = requestedDates
    .filter((date) => date >= plan.startsOn && date <= programEndsOn)
    .map((date) => historyDay(db, date));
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
    program: programSummary(plan, sessions[0]?.date ?? (to < plan.startsOn ? plan.startsOn : programEndsOn)),
    requiredSummary: summary,
    sessions,
    missingCalibrationFields,
    symptomNotes,
  };
}

export function getProgram(suppliedDb?: TrainingDatabase): { program: BlockOnePlan; lowerVariants: PlanBlock[] } {
  return { program: activePlan(readyDb(suppliedDb)), lowerVariants: [lowerABlock, lowerBBlock] };
}

export function getExport(suppliedDb?: TrainingDatabase) {
  const db = readyDb(suppliedDb);
  return {
    exportedAt: new Date().toISOString(),
    programs: db.select().from(programs).all().map((row) => ({ ...row, plan: parseJson(row.planJson, {}), planJson: undefined })),
    days: db.select().from(days).orderBy(asc(days.date)).all().map((day) => ({
      ...day,
      blocks: db.select().from(blocks).where(eq(blocks.dayId, day.id)).all().map((block) => ({
        ...block,
        replacement: parseJson(block.replacement, null),
        sets: db.select().from(sets).where(eq(sets.blockId, block.id)).orderBy(asc(sets.id)).all().map(setEntry),
        activities: db.select().from(activities).where(eq(activities.blockId, block.id)).orderBy(asc(activities.id)).all().map(activityEntry),
      })),
    })),
  };
}

export function existingDates(from: string, to: string, suppliedDb?: TrainingDatabase): string[] {
  const db = readyDb(suppliedDb);
  return db.select({ date: days.date }).from(days).where(and(gte(days.date, from), lte(days.date, to))).orderBy(asc(days.date)).all().map((row) => row.date);
}
