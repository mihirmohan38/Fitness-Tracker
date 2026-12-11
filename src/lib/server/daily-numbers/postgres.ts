/**
 * Daily numbers on hosted PostgreSQL. Every function takes the profile id
 * first and every statement is scoped to it, except the one lookup that finds
 * the profile an ingest token belongs to (by the token's hash).
 * `tests/backend/profile-scope.test.ts` checks this file's SQL statically.
 */
import type { Sql } from "postgres";

import type { DailyNumbersResponse, DailyTargets, DeletedFoodEntry, FoodEntry, StepsRecord, StepsSource } from "@/lib/daily-numbers";
import { planToday } from "@/lib/week-schedule";

import { hostedDatabase } from "../production-data";
import type { ProductionQuerySql, ProductionRootSql } from "../production-database";
import { generateIngestToken, hashIngestToken, isIngestTokenFormat, sameTokenHash } from "./ingest-token";
import {
  dailyRangeSchema,
  foodEntryIdSchema,
  foodEntryInputSchema,
  foodEntryPatchSchema,
  isoDateSchema,
  nutritionFrom,
  roundGrams,
  stepsInputSchema,
  targetChanges,
  targetsFrom,
  targetsInputSchema,
  writableDate,
} from "./validation";

export type DailyNumbersQueryLabel = "daily-read" | "food-read" | "plan-timezone" | "targets-write" | "steps-write" | "food-write" | "ingest-write" | "ingest-lookup";
export interface DailyNumbersRepositoryOptions { sql?: Sql | ProductionRootSql; onQuery?: (label: DailyNumbersQueryLabel) => void }

type Row = Record<string, unknown>;
interface Context { userId: string; sql: ProductionQuerySql; onQuery?: (label: DailyNumbersQueryLabel) => void }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FOOD_ENTRY_NOT_FOUND = "Food entry not found.";

function context(userId: string, options?: DailyNumbersRepositoryOptions): Context {
  if (typeof userId !== "string" || !UUID.test(userId)) throw new Error("A profile id is required for data access.");
  return { userId, sql: (options?.sql ?? hostedDatabase()) as unknown as ProductionQuerySql, onQuery: options?.onQuery };
}

function query(ctx: Context, label: DailyNumbersQueryLabel): ProductionQuerySql {
  ctx.onQuery?.(label);
  return ctx.sql;
}

const isoTimestamp = (value: unknown): string => (value instanceof Date ? value : new Date(String(value))).toISOString();

function toFoodEntry(row: Row): FoodEntry {
  return {
    id: Number(row.id),
    date: String(row.date),
    label: String(row.label),
    calories: Number(row.calories),
    proteinG: roundGrams(Number(row.protein_g)),
    carbsG: roundGrams(Number(row.carbs_g)),
    fatG: roundGrams(Number(row.fat_g)),
    createdAt: isoTimestamp(row.created_at),
  };
}

const targetsRow = (row: Row | undefined): DailyTargets => targetsFrom(row && { steps: row.steps, calories: row.calories, proteinG: row.protein_g, carbsG: row.carbs_g, fatG: row.fat_g });

/** Today in the active plan's time zone (Chicago without a plan). One statement; honours the test pin like every other server rule. */
async function profileToday(ctx: Context): Promise<string> {
  const [row] = await query(ctx, "plan-timezone")`select (case when jsonb_typeof(plan_json)='string' then (plan_json #>> '{}')::jsonb else plan_json end) ->> 'timezone' as timezone from programs where user_id=${ctx.userId}::uuid and active=true order by id limit 1` as Row[];
  return planToday(row ? { timezone: (row.timezone as string | null) ?? undefined } : null);
}

/**
 * Read-only. One statement whatever the range or the number of entries: the
 * requested dates, that day's steps, the summed food and the targets.
 */
export async function getDailyNumbers(userId: string, range: unknown, options?: DailyNumbersRepositoryOptions): Promise<DailyNumbersResponse> {
  const ctx = context(userId, options);
  const { from, to } = dailyRangeSchema.parse(range);
  const rows = await query(ctx, "daily-read")`
    with requested as (
      select day::date as date from generate_series(${from}::date, ${to}::date, interval '1 day') as day
    ), food as (
      select f.date, sum(f.calories)::int as calories, sum(f.protein_g) as protein_g, sum(f.carbs_g) as carbs_g, sum(f.fat_g) as fat_g, count(*)::int as entry_count
      from food_entries f where f.user_id=${ctx.userId}::uuid and f.date between ${from}::date and ${to}::date group by f.date
    )
    select r.date::text as date, s.steps, s.source, food.calories, food.protein_g, food.carbs_g, food.fat_g, food.entry_count,
      t.steps as target_steps, t.calories as target_calories, t.protein_g as target_protein_g, t.carbs_g as target_carbs_g, t.fat_g as target_fat_g
    from requested r
    left join daily_steps s on s.user_id=${ctx.userId}::uuid and s.date=r.date
    left join food on food.date=r.date
    left join daily_targets t on t.user_id=${ctx.userId}::uuid
    order by r.date
  ` as Row[];
  const first = rows[0];
  return {
    from,
    to,
    targets: targetsFrom(first && { steps: first.target_steps, calories: first.target_calories, proteinG: first.target_protein_g, carbsG: first.target_carbs_g, fatG: first.target_fat_g }),
    days: rows.map((row) => ({
      date: String(row.date),
      steps: row.steps == null ? null : Number(row.steps),
      stepsSource: (row.source as StepsSource | null) ?? null,
      nutrition: nutritionFrom({ calories: row.calories, proteinG: row.protein_g, carbsG: row.carbs_g, fatG: row.fat_g, entryCount: row.entry_count }),
    })),
  };
}

/** Read-only. One day's entries, oldest first. */
export async function getFoodEntries(userId: string, date: unknown, options?: DailyNumbersRepositoryOptions): Promise<FoodEntry[]> {
  const ctx = context(userId, options);
  const day = isoDateSchema.parse(date);
  const rows = await query(ctx, "food-read")`select id, date::text as date, label, calories, protein_g, carbs_g, fat_g, created_at from food_entries where user_id=${ctx.userId}::uuid and date=${day}::date order by id` as Row[];
  return rows.map(toFoodEntry);
}

/** Omitted targets are left unchanged; a target given as null is cleared. */
export async function setTargets(userId: string, input: unknown, options?: DailyNumbersRepositoryOptions): Promise<DailyTargets> {
  const ctx = context(userId, options);
  const change = targetChanges(targetsInputSchema.parse(input));
  const [row] = await query(ctx, "targets-write")`
    insert into daily_targets (user_id, steps, calories, protein_g, carbs_g, fat_g, updated_at)
    values (${ctx.userId}::uuid, ${change.steps.value}::int, ${change.calories.value}::int, ${change.proteinG.value}::int, ${change.carbsG.value}::int, ${change.fatG.value}::int, now())
    on conflict (user_id) do update set
      steps = case when ${change.steps.given}::boolean then excluded.steps else daily_targets.steps end,
      calories = case when ${change.calories.given}::boolean then excluded.calories else daily_targets.calories end,
      protein_g = case when ${change.proteinG.given}::boolean then excluded.protein_g else daily_targets.protein_g end,
      carbs_g = case when ${change.carbsG.given}::boolean then excluded.carbs_g else daily_targets.carbs_g end,
      fat_g = case when ${change.fatG.given}::boolean then excluded.fat_g else daily_targets.fat_g end,
      updated_at = now()
    returning steps, calories, protein_g, carbs_g, fat_g
  ` as Row[];
  return targetsRow(row);
}

/** Replaces the day's steps. The date defaults to the profile's today. */
export async function setSteps(userId: string, input: unknown, options?: DailyNumbersRepositoryOptions): Promise<StepsRecord> {
  const ctx = context(userId, options);
  const parsed = stepsInputSchema.parse(input);
  const date = writableDate(parsed.date, await profileToday(ctx));
  const [row] = await query(ctx, "steps-write")`
    insert into daily_steps (user_id, date, steps, source, updated_at) values (${ctx.userId}::uuid, ${date}::date, ${parsed.steps}::int, ${parsed.source}, now())
    on conflict (user_id, date) do update set steps = excluded.steps, source = excluded.source, updated_at = now()
    returning date::text as date, steps, source
  ` as Row[];
  return { date: String(row.date), steps: Number(row.steps), source: row.source as StepsSource };
}

/** Records one food entry. The date defaults to the profile's today. */
export async function addFoodEntry(userId: string, input: unknown, options?: DailyNumbersRepositoryOptions): Promise<FoodEntry> {
  const ctx = context(userId, options);
  const parsed = foodEntryInputSchema.parse(input);
  const date = writableDate(parsed.date, await profileToday(ctx));
  const [row] = await query(ctx, "food-write")`
    insert into food_entries (user_id, date, label, calories, protein_g, carbs_g, fat_g)
    values (${ctx.userId}::uuid, ${date}::date, ${parsed.label}, ${parsed.calories}::int, ${parsed.proteinG}::numeric, ${parsed.carbsG}::numeric, ${parsed.fatG}::numeric)
    returning id, date::text as date, label, calories, protein_g, carbs_g, fat_g, created_at
  ` as Row[];
  return toFoodEntry(row);
}

/** Changes only the fields given. Another profile's entry is "not found" and is left alone. */
export async function updateFoodEntry(userId: string, id: unknown, input: unknown, options?: DailyNumbersRepositoryOptions): Promise<FoodEntry> {
  const ctx = context(userId, options);
  const entryId = foodEntryIdSchema.parse(id);
  const patch = foodEntryPatchSchema.parse(input);
  const date = patch.date ? writableDate(patch.date, await profileToday(ctx)) : null;
  const [row] = await query(ctx, "food-write")`
    update food_entries set
      date = coalesce(${date}::date, date),
      label = coalesce(${patch.label ?? null}::text, label),
      calories = coalesce(${patch.calories ?? null}::int, calories),
      protein_g = coalesce(${patch.proteinG ?? null}::numeric, protein_g),
      carbs_g = coalesce(${patch.carbsG ?? null}::numeric, carbs_g),
      fat_g = coalesce(${patch.fatG ?? null}::numeric, fat_g)
    where user_id=${ctx.userId}::uuid and id=${entryId}::bigint
    returning id, date::text as date, label, calories, protein_g, carbs_g, fat_g, created_at
  ` as Row[];
  if (!row) throw new Error(FOOD_ENTRY_NOT_FOUND);
  return toFoodEntry(row);
}

/** Another profile's entry is "not found" and is left alone. */
export async function deleteFoodEntry(userId: string, id: unknown, options?: DailyNumbersRepositoryOptions): Promise<DeletedFoodEntry> {
  const ctx = context(userId, options);
  const entryId = foodEntryIdSchema.parse(id);
  const [row] = await query(ctx, "food-write")`delete from food_entries where user_id=${ctx.userId}::uuid and id=${entryId}::bigint returning id` as Row[];
  if (!row) throw new Error(FOOD_ENTRY_NOT_FOUND);
  return { deleted: true, id: Number(row.id) };
}

/** Creates the profile's ingest token, replacing any previous one. Returns the token; only its hash is stored. */
export async function createIngestToken(userId: string, options?: DailyNumbersRepositoryOptions): Promise<string> {
  const ctx = context(userId, options);
  const token = generateIngestToken();
  const hash = hashIngestToken(token);
  await query(ctx, "ingest-write")`
    insert into ingest_tokens (user_id, token_hash, created_at, last_used_at) values (${ctx.userId}::uuid, ${hash}, now(), null)
    on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = now(), last_used_at = null
  `;
  return token;
}

/**
 * The profile an ingest token belongs to, or null. The row is found by the
 * token's SHA-256 hash (so lookup timing says nothing about the token), the
 * stored hash is then compared in constant time, and the use is recorded.
 */
export async function resolveIngestToken(token: string, options?: DailyNumbersRepositoryOptions): Promise<string | null> {
  if (!isIngestTokenFormat(token)) return null;
  const root: Context = { userId: "", sql: (options?.sql ?? hostedDatabase()) as unknown as ProductionQuerySql, onQuery: options?.onQuery };
  const hash = hashIngestToken(token);
  const [row] = await query(root, "ingest-lookup")`select user_id::text as user_id, token_hash from ingest_tokens where token_hash=${hash}` as Row[];
  if (!row || !sameTokenHash(String(row.token_hash), hash)) return null;
  const owner = String(row.user_id);
  await query(root, "ingest-write")`update ingest_tokens set last_used_at=now() where user_id=${owner}::uuid and token_hash=${hash}`;
  return owner;
}
