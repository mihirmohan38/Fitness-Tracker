import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { getTodayWithSql, textDate } from "@/lib/server/production-data";
import { publishProductionProgram } from "@/db/production-seed";
import { blockOnePlan } from "@/data/block-1";

import { TEST_USER_ID, applyMigrationsFrom, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const MULTI_USER_MIGRATION = "20261211120000";

test("checked-in migrations build an isolated PostgreSQL database", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const tables = await sql<{ table_name: string }[]>`
      select table_name
      from information_schema.tables
      where table_schema = 'public'
      order by table_name
    `;

    const tableNames = new Set(tables.map((row) => row.table_name));
    for (const requiredTable of ["activities", "blocks", "days", "programs", "sets", "week_adjustments"]) {
      assert.ok(tableNames.has(requiredTable), `missing migrated table: ${requiredTable}`);
    }

    const indexes = await sql<{ indexname: string }[]>`
      select indexname
      from pg_indexes
      where schemaname = 'public'
      order by indexname
    `;
    const indexNames = new Set(indexes.map((row) => row.indexname));
    assert.ok(indexNames.has("days_user_date_key"));
    assert.ok(indexNames.has("blocks_user_day_block_key"));
    assert.ok(indexNames.has("sets_user_block_exercise_number_key"));
    assert.ok(indexNames.has("week_adjustments_pkey"));
    assert.ok(indexNames.has("programs_one_active_per_user"));

    const blockColumns = await sql<{ column_name: string; is_nullable: string; column_default: string | null }[]>`
      select column_name, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'blocks'
        and column_name in ('session_prescription_json', 'prescription_revision')
      order by column_name
    `;
    assert.deepEqual(blockColumns.map((column) => column.column_name), ["prescription_revision", "session_prescription_json"]);
    assert.equal(blockColumns.find((column) => column.column_name === "prescription_revision")?.is_nullable, "NO");
    assert.match(blockColumns.find((column) => column.column_name === "prescription_revision")?.column_default ?? "", /0/);

    const dayColumns = await sql<{ column_name: string; is_nullable: string; column_default: string | null }[]>`
      select column_name, is_nullable, column_default
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'days'
        and column_name in ('workout_prescription_json', 'workout_prescription_revision')
      order by column_name
    `;
    assert.deepEqual(dayColumns.map((column) => column.column_name), ["workout_prescription_json", "workout_prescription_revision"]);
    assert.equal(dayColumns.find((column) => column.column_name === "workout_prescription_json")?.is_nullable, "YES");
    assert.equal(dayColumns.find((column) => column.column_name === "workout_prescription_revision")?.is_nullable, "NO");
    assert.match(dayColumns.find((column) => column.column_name === "workout_prescription_revision")?.column_default ?? "", /0/);
  }, { includeProgramPublications: true });
});

test("automatic v7 publication migration activates Lower B for the pinned test date", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await sql`
      insert into programs (id, name, version, starts_on, plan_json, active)
      values ('older-program', 'Older program', 'v1', ${blockOnePlan.startsOn}::date, '{}'::jsonb, true)
    `;
    await sql`insert into days (id, date, program_id) values ('day_2026-10-25', '2026-10-25', 'older-program')`;
    await sql`insert into blocks (id, day_id, block_key) values ('day_2026-10-25_lower_a', 'day_2026-10-25', 'lower_a')`;

    const migration = await readFile(
      path.join(process.cwd(), "supabase", "migrations", "20261025190000_publish_block_1_v7.sql"),
      "utf8",
    );
    await sql.unsafe(migration);
    // The publication is replayed at its historical position; the ownership
    // migration then runs over the published rows, as it does in production.
    await applyMigrationsFrom(sql, MULTI_USER_MIGRATION);

    const active = await sql<{ id: string }[]>`select id from programs where active`;
    assert.deepEqual(active.map((row) => row.id), [blockOnePlan.id]);
    const [day] = await sql<{ program_id: string }[]>`select program_id from days where id = 'day_2026-10-25'`;
    assert.equal(day.program_id, blockOnePlan.id);
    const remainingBlocks = await sql`select id from blocks where day_id = 'day_2026-10-25'`;
    assert.equal(remainingBlocks.length, 0);
    const [adjustment] = await sql<{ mapping_json: Record<string, { lowerVariant: string }> }[]>`
      select mapping_json from week_adjustments
      where program_id = ${blockOnePlan.id} and week_start = '2026-10-25'
    `;
    assert.equal(adjustment.mapping_json["2026-10-25"]?.lowerVariant, "lower_b");
    const today = await getTodayWithSql(TEST_USER_ID, "2026-10-25", sql);
    assert.equal(today.mainBlock?.blockKey, "lower_b");
  }, { migrationsBefore: MULTI_USER_MIGRATION });
});

test("day workout prescription migration upgrades existing days and is repeatable", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await sql`
      insert into programs (id, name, version, starts_on, plan_json, active)
      values ('upgrade-program', 'Upgrade program', 'v1', '2026-09-07', '{}'::jsonb, true)
    `;
    await sql`
      insert into days (id, date, program_id)
      values ('day_2026-09-07', '2026-09-07', 'upgrade-program')
    `;
    await sql`alter table public.days drop constraint if exists days_workout_prescription_revision_nonnegative`;
    await sql`alter table public.days drop column workout_prescription_json, drop column workout_prescription_revision`;

    const migration = await readFile(
      path.join(process.cwd(), "supabase", "migrations", "20261016120000_day_workout_prescription.sql"),
      "utf8",
    );
    await sql.unsafe(migration);
    await sql.unsafe(migration);

    const [day] = await sql<{
      id: string;
      workout_prescription_json: unknown;
      workout_prescription_revision: number;
    }[]>`
      select id, workout_prescription_json, workout_prescription_revision
      from days
      where id = 'day_2026-09-07'
    `;
    assert.equal(day.id, "day_2026-09-07");
    assert.equal(day.workout_prescription_json, null);
    assert.equal(day.workout_prescription_revision, 0);
    await assert.rejects(
      sql`update days set workout_prescription_revision=-1 where id='day_2026-09-07'`,
      /days_workout_prescription_revision_nonnegative/,
    );
  });
});

test("PostgreSQL date values normalize without a timezone shift", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await sql`
      insert into programs (id, name, version, starts_on, plan_json, active)
      values ('date-test', 'Date Test', 'v1', '2026-09-07', '{}'::jsonb, true)
    `;
    await sql`
      insert into days (id, date, program_id)
      values ('day_2026-09-07', '2026-09-07', 'date-test')
    `;

    const [row] = await sql<{ date: unknown; date_text: string }[]>`
      select date, date::text as date_text
      from days
      where id = 'day_2026-09-07'
    `;

    assert.equal(row.date_text, "2026-09-07");
    assert.equal(textDate(row.date), "2026-09-07");
  });
});

test("production SQL is valid with prepared statements disabled", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const [settings] = await sql<{ database_name: string; server_version: string }[]>`
      select current_database() as database_name, current_setting('server_version') as server_version
    `;
    const preparedStatements = await sql<{ name: string }[]>`
      select name from pg_prepared_statements
    `;

    assert.match(settings.database_name, /^training_log_test_/);
    assert.match(settings.server_version, /^\d+/);
    assert.equal(preparedStatements.length, 0);
  });
});

test("production program publication is atomic, idempotent, and activates one immutable version", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await sql`
      insert into programs (id, name, version, starts_on, plan_json, active)
      values ('older-program', 'Older program', 'v1', ${blockOnePlan.startsOn}::date, '{}'::jsonb, true)
    `;
    await sql`insert into days (id, date, program_id) values ('day_2026-10-25', '2026-10-25', 'older-program')`;
    await sql`insert into blocks (id, day_id, block_key) values ('day_2026-10-25_lower_a', 'day_2026-10-25', 'lower_a')`;

    await publishProductionProgram(sql);
    await publishProductionProgram(sql);

    const rows = await sql<{ id: string; active: boolean }[]>`select id, active from programs order by id`;
    assert.equal(rows.filter((row) => row.active).length, 1);
    assert.equal(rows.find((row) => row.active)?.id, blockOnePlan.id);
    const [reboundDay] = await sql<{ program_id: string }[]>`select program_id from days where id = 'day_2026-10-25'`;
    assert.equal(reboundDay.program_id, blockOnePlan.id);
    const reboundBlocks = await sql`select id from blocks where day_id = 'day_2026-10-25'`;
    assert.equal(reboundBlocks.length, 0);
    const today = await getTodayWithSql(TEST_USER_ID, "2026-10-25", sql);
    assert.equal(today.mainBlock?.blockKey, "lower_b");

    await sql`update programs set name = 'Mutated' where id = ${blockOnePlan.id}`;
    await assert.rejects(publishProductionProgram(sql), /immutable/);
    const [mutated] = await sql<{ name: string }[]>`select name from programs where id = ${blockOnePlan.id}`;
    assert.equal(mutated.name, "Mutated");
  });
});
