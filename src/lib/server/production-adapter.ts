/**
 * Production persistence bridge.
 *
 * The existing domain service is intentionally synchronous (and remains the
 * local/test SQLite implementation).  A Vercel request cannot keep a SQLite
 * file, so this module uses a request-scoped in-memory SQLite work area and
 * treats Postgres as the durable store.  Nothing under /var/task is created.
 * Keeping the domain rules in one place also means local behaviour remains
 * byte-for-byte compatible while the async Postgres conversion is rolled out.
 */
import postgres from "postgres";

import { createDatabase, closeDatabase, type TrainingDatabase } from "@/db/client";
import { migrate } from "@/db/migrate";
import { seed } from "@/db/seed";

type SqliteRow = Record<string, unknown>;

function databaseUrl(): string {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("DATABASE_URL is required for the production database adapter.");
  return value;
}

function value(value: unknown): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function json(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value ?? {});
}

async function pull(sql: postgres.Sql, db: TrainingDatabase): Promise<void> {
  const [programRows, dayRows, blockRows, setRows, activityRows] = await Promise.all([
    sql`select id, name, version, starts_on, plan_json, active from programs`,
    sql`select id, date, program_id, note from days`,
    sql`select id, day_id, block_key, status, replacement, started_at, completed_at, note from blocks`,
    sql`select id, block_id, exercise_key, set_number, load_mode, load_value, load_unit, band_label, reps, left_reps, right_reps, rir, rest_seconds, details_json, completed_at from sets`,
    sql`select id, block_id, activity_key, status, duration_seconds, details_json, completed_at from activities`,
  ]);
  const native = db.$client;
  native.exec("delete from activities; delete from sets; delete from blocks; delete from days; delete from programs;");
  const program = native.prepare("insert into programs (id,name,version,starts_on,plan_json,active) values (?,?,?,?,?,?)");
  for (const row of programRows as SqliteRow[]) program.run(row.id, row.name, row.version, value(row.starts_on), json(row.plan_json), row.active ? 1 : 0);
  const day = native.prepare("insert into days (id,date,program_id,note) values (?,?,?,?)");
  for (const row of dayRows as SqliteRow[]) day.run(row.id, value(row.date), row.program_id, row.note ?? null);
  const block = native.prepare("insert into blocks (id,day_id,block_key,status,replacement,started_at,completed_at,note) values (?,?,?,?,?,?,?,?)");
  for (const row of blockRows as SqliteRow[]) block.run(row.id, row.day_id, row.block_key, row.status, row.replacement == null ? null : json(row.replacement), value(row.started_at), value(row.completed_at), row.note ?? null);
  const set = native.prepare("insert into sets (id,block_id,exercise_key,set_number,load_mode,load_value,load_unit,band_label,reps,left_reps,right_reps,rir,rest_seconds,details_json,completed_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (const row of setRows as SqliteRow[]) set.run(row.id, row.block_id, row.exercise_key, row.set_number, row.load_mode, row.load_value, row.load_unit ?? null, row.band_label ?? null, row.reps ?? null, row.left_reps ?? null, row.right_reps ?? null, row.rir ?? null, row.rest_seconds ?? null, json(row.details_json), value(row.completed_at));
  const activity = native.prepare("insert into activities (id,block_id,activity_key,status,duration_seconds,details_json,completed_at) values (?,?,?,?,?,?,?)");
  for (const row of activityRows as SqliteRow[]) activity.run(row.id, row.block_id, row.activity_key, row.status, row.duration_seconds ?? null, json(row.details_json), value(row.completed_at));
}

async function push(sql: postgres.Sql, db: TrainingDatabase): Promise<void> {
  const native = db.$client;
  const programs = native.prepare("select * from programs").all() as SqliteRow[];
  const days = native.prepare("select * from days").all() as SqliteRow[];
  const blocks = native.prepare("select * from blocks").all() as SqliteRow[];
  const sets = native.prepare("select * from sets").all() as SqliteRow[];
  const activities = native.prepare("select * from activities").all() as SqliteRow[];
  await sql.begin(async (tx) => {
    await tx`delete from activities`; await tx`delete from sets`; await tx`delete from blocks`; await tx`delete from days`; await tx`delete from programs`;
    for (const row of programs) await tx`insert into programs (id,name,version,starts_on,plan_json,active) values (${row.id as string},${row.name as string},${row.version as string},${row.starts_on as string},${json(row.plan_json)}::jsonb,${Boolean(row.active)})`;
    for (const row of days) await tx`insert into days (id,date,program_id,note) values (${row.id as string},${row.date as string},${row.program_id as string},${row.note as string | null})`;
    for (const row of blocks) await tx`insert into blocks (id,day_id,block_key,status,replacement,started_at,completed_at,note) values (${row.id as string},${row.day_id as string},${row.block_key as string},${row.status as string},${row.replacement == null ? null : json(row.replacement)}::jsonb,${row.started_at as string | null},${row.completed_at as string | null},${row.note as string | null})`;
    for (const row of sets) await tx`insert into sets (id,block_id,exercise_key,set_number,load_mode,load_value,load_unit,band_label,reps,left_reps,right_reps,rir,rest_seconds,details_json,completed_at) values (${row.id as number},${row.block_id as string},${row.exercise_key as string},${row.set_number as number},${row.load_mode as string},${row.load_value as number | null},${row.load_unit as string | null},${row.band_label as string | null},${row.reps as number | null},${row.left_reps as number | null},${row.right_reps as number | null},${row.rir as number | null},${row.rest_seconds as number | null},${json(row.details_json)}::jsonb,${row.completed_at as string | null})`;
    for (const row of activities) await tx`insert into activities (id,block_id,activity_key,status,duration_seconds,details_json,completed_at) values (${row.id as number},${row.block_id as string},${row.activity_key as string},${row.status as string},${row.duration_seconds as number | null},${json(row.details_json)}::jsonb,${row.completed_at as string | null})`;
    // Restore identity sequences after explicit IDs from SQLite are inserted.
    await tx`select setval(pg_get_serial_sequence('sets', 'id'), coalesce((select max(id) from sets), 1), true)`;
    await tx`select setval(pg_get_serial_sequence('activities', 'id'), coalesce((select max(id) from activities), 1), true)`;
  });
}

/** Run synchronous domain logic against a request-local work area backed by Postgres. */
export async function withProductionDatabase<T>(operation: (db: TrainingDatabase) => T): Promise<T> {
  const sql = postgres(databaseUrl(), { max: 1, prepare: false, idle_timeout: 5, connect_timeout: 10 });
  const db = createDatabase(":memory:");
  try {
    migrate(db);
    seed(db);
    // A newly migrated project has no canonical plan yet. Keep the local seed
    // and make it durable before any pull could replace it with an empty state.
    if ((await sql`select id from programs limit 1`).length) await pull(sql, db);
    else await push(sql, db);
    const result = operation(db);
    await push(sql, db);
    return result;
  } finally {
    closeDatabase(db);
    await sql.end({ timeout: 2 });
  }
}
