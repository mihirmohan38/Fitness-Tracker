import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const programs = sqliteTable("programs", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  version: text("version").notNull(),
  startsOn: text("starts_on").notNull(),
  planJson: text("plan_json").notNull(),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

export const days = sqliteTable(
  "days",
  {
    id: text("id").primaryKey(),
    date: text("date").notNull(),
    programId: text("program_id").notNull().references(() => programs.id),
    note: text("note"),
    workoutPrescriptionJson: text("workout_prescription_json"),
    workoutPrescriptionRevision: integer("workout_prescription_revision").notNull().default(0),
  },
  (table) => [uniqueIndex("days_date_unique").on(table.date), index("days_date_idx").on(table.date)],
);

export const blocks = sqliteTable(
  "blocks",
  {
    id: text("id").primaryKey(),
    dayId: text("day_id").notNull().references(() => days.id),
    blockKey: text("block_key").notNull(),
    status: text("status").notNull().default("not_started"),
    replacement: text("replacement"),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    note: text("note"),
    sessionPrescriptionJson: text("session_prescription_json"),
    prescriptionRevision: integer("prescription_revision").notNull().default(0),
  },
  (table) => [uniqueIndex("blocks_day_key_unique").on(table.dayId, table.blockKey), index("blocks_day_idx").on(table.dayId)],
);

export const sets = sqliteTable(
  "sets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    blockId: text("block_id").notNull().references(() => blocks.id),
    exerciseKey: text("exercise_key").notNull(),
    setNumber: integer("set_number").notNull(),
    loadMode: text("load_mode").notNull(),
    loadValue: real("load_value"),
    loadUnit: text("load_unit"),
    bandLabel: text("band_label"),
    reps: integer("reps"),
    leftReps: integer("left_reps"),
    rightReps: integer("right_reps"),
    rir: real("rir"),
    restSeconds: integer("rest_seconds"),
    detailsJson: text("details_json").notNull().default("{}"),
    completedAt: text("completed_at"),
  },
  (table) => [
    uniqueIndex("sets_block_exercise_number_unique").on(table.blockId, table.exerciseKey, table.setNumber),
    index("sets_exercise_history_idx").on(table.exerciseKey, table.completedAt),
  ],
);

export const activities = sqliteTable(
  "activities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    blockId: text("block_id").notNull().references(() => blocks.id),
    activityKey: text("activity_key").notNull(),
    status: text("status").notNull().default("not_started"),
    durationSeconds: integer("duration_seconds"),
    detailsJson: text("details_json").notNull().default("{}"),
    completedAt: text("completed_at"),
  },
  (table) => [uniqueIndex("activities_block_key_unique").on(table.blockId, table.activityKey)],
);

export const weekAdjustments = sqliteTable(
  "week_adjustments",
  {
    programId: text("program_id").notNull().references(() => programs.id),
    weekStart: text("week_start").notNull(),
    mappingJson: text("mapping_json").notNull().default("{}"),
    previousMappingJson: text("previous_mapping_json"),
    revision: integer("revision").notNull().default(0),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.programId, table.weekStart] })],
);

/** Daily numbers (drizzle/0004_daily_numbers.sql). One implicit profile locally, so no user_id. */
export const dailyTargets = sqliteTable("daily_targets", {
  id: integer("id").primaryKey(),
  steps: integer("steps"),
  calories: integer("calories"),
  proteinG: integer("protein_g"),
  carbsG: integer("carbs_g"),
  fatG: integer("fat_g"),
  updatedAt: text("updated_at").notNull(),
});

export const dailySteps = sqliteTable("daily_steps", {
  date: text("date").primaryKey(),
  steps: integer("steps").notNull(),
  source: text("source").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const foodEntries = sqliteTable(
  "food_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    date: text("date").notNull(),
    label: text("label").notNull(),
    calories: integer("calories").notNull(),
    proteinG: real("protein_g").notNull(),
    carbsG: real("carbs_g").notNull(),
    fatG: real("fat_g").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("food_entries_date_idx").on(table.date)],
);

export const ingestTokens = sqliteTable("ingest_tokens", {
  id: integer("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: text("created_at").notNull(),
  lastUsedAt: text("last_used_at"),
});

export type ProgramRow = typeof programs.$inferSelect;
export type DayRow = typeof days.$inferSelect;
export type BlockRow = typeof blocks.$inferSelect;
export type SetRow = typeof sets.$inferSelect;
export type ActivityRow = typeof activities.$inferSelect;
export type WeekAdjustmentRow = typeof weekAdjustments.$inferSelect;
