import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { TEST_USER_ID, applyMigrationsFrom, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const DAILY_NUMBERS_MIGRATION = "20261212090000";
const DAILY_TABLES = ["daily_steps", "daily_targets", "food_entries", "ingest_tokens"];
const options = { skip: !hasPostgresTestDatabase() };

async function assertDailyTables(sql: Sql): Promise<void> {
  const tables = await sql<Array<{ tablename: string; rowsecurity: boolean }>>`
    select tablename, rowsecurity from pg_tables where schemaname='public' and tablename = any(${DAILY_TABLES})
    order by tablename
  `;
  assert.deepEqual(tables.map((row) => row.tablename), DAILY_TABLES);
  for (const table of tables) assert.equal(table.rowsecurity, true, `${table.tablename} must have row-level security enabled`);
  const policies = await sql`select policyname from pg_policies where schemaname='public' and tablename = any(${DAILY_TABLES})`;
  assert.equal(policies.length, 0, "no policies: the Data API sees nothing");

  const ownerColumns = await sql<Array<{ table_name: string; is_nullable: string }>>`
    select table_name, is_nullable from information_schema.columns
    where table_schema='public' and column_name='user_id' and table_name = any(${DAILY_TABLES})
    order by table_name
  `;
  assert.deepEqual(ownerColumns.map((row) => [row.table_name, row.is_nullable]), DAILY_TABLES.map((table) => [table, "NO"]));
  const foreignKeys = await sql<Array<{ table_name: string }>>`
    select tc.table_name from information_schema.table_constraints tc
    join information_schema.constraint_column_usage ccu on ccu.constraint_name=tc.constraint_name and ccu.table_schema=tc.table_schema
    where tc.table_schema='public' and tc.constraint_type='FOREIGN KEY' and ccu.table_name='profiles' and tc.table_name = any(${DAILY_TABLES})
    order by tc.table_name
  `;
  assert.deepEqual(foreignKeys.map((row) => row.table_name), DAILY_TABLES);
}

async function assertConstraints(sql: Sql): Promise<void> {
  const owner = TEST_USER_ID;
  await sql`insert into daily_steps (user_id,date,steps,source) values (${owner}::uuid,'2026-12-10',200000,'automation')`;
  await assert.rejects(sql`insert into daily_steps (user_id,date,steps,source) values (${owner}::uuid,'2026-12-11',200001,'manual')`, /check constraint/);
  await assert.rejects(sql`insert into daily_steps (user_id,date,steps,source) values (${owner}::uuid,'2026-12-11',-1,'manual')`, /check constraint/);
  await assert.rejects(sql`insert into daily_steps (user_id,date,steps,source) values (${owner}::uuid,'2026-12-11',1,'watch')`, /check constraint/);
  await assert.rejects(sql`insert into daily_steps (user_id,date,steps,source) values (${owner}::uuid,'2026-12-10',1,'manual')`, /duplicate key/);

  await sql`insert into daily_targets (user_id,steps) values (${owner}::uuid,10000)`;
  await assert.rejects(sql`update daily_targets set calories=20001 where user_id=${owner}::uuid`, /check constraint/);
  await assert.rejects(sql`update daily_targets set protein_g=-1 where user_id=${owner}::uuid`, /check constraint/);

  await sql`insert into food_entries (user_id,date,label,calories,protein_g,carbs_g,fat_g) values (${owner}::uuid,'2026-12-10','Toast',200,6.5,30,3.2)`;
  await assert.rejects(sql`insert into food_entries (user_id,date,label,calories,protein_g,carbs_g,fat_g) values (${owner}::uuid,'2026-12-10','',200,1,1,1)`, /check constraint/);
  await assert.rejects(sql`insert into food_entries (user_id,date,label,calories,protein_g,carbs_g,fat_g) values (${owner}::uuid,'2026-12-10','x',-5,1,1,1)`, /check constraint/);
  await assert.rejects(sql`insert into food_entries (user_id,date,label,calories,protein_g,carbs_g,fat_g) values ('00000000-0000-4000-8000-00000000dead'::uuid,'2026-12-10','x',1,1,1,1)`, /foreign key/);

  await sql`insert into ingest_tokens (user_id,token_hash) values (${owner}::uuid,${"a".repeat(64)})`;
  await assert.rejects(sql`insert into ingest_tokens (user_id,token_hash) values (${owner}::uuid,${"b".repeat(64)})`, /duplicate key/);
  await assert.rejects(sql`update ingest_tokens set token_hash='tl_ingest_plaintext' where user_id=${owner}::uuid`, /check constraint/);
}

test("the daily numbers migration builds its tables on a fresh database", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await assertDailyTables(sql);
    await assertConstraints(sql);
  }, { includeProgramPublications: true });
});

test("the daily numbers migration applies to a database that already has profiles and training", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const other = "00000000-0000-4000-8000-000000000002";
    await sql`insert into profiles (id,email,auth_user_id) values (${other}::uuid,'person@example.test','22222222-2222-4222-8222-222222222222'::uuid)`;
    await sql`insert into programs (user_id,id,name,version,starts_on,plan_json,active) values (${other}::uuid,'p1','Plan','v1','2026-09-07','{}'::jsonb,true)`;
    await sql`insert into days (user_id,id,date,program_id) values (${other}::uuid,'day_2026-09-07','2026-09-07','p1')`;
    await sql`insert into blocks (user_id,id,day_id,block_key,status) values (${other}::uuid,'2026-09-07_upper_a','day_2026-09-07','upper_a','complete')`;
    await sql`insert into sets (user_id,block_id,exercise_key,set_number,load_mode,load_value,load_unit,reps,details_json,completed_at) values (${other}::uuid,'2026-09-07_upper_a','bench_press',1,'external_weight',135,'lb',6,'{}'::jsonb,'2026-09-07T12:00:00Z')`;
    const before = await sql`select (select count(*) from profiles)::int as profiles, (select count(*) from programs)::int as programs, (select count(*) from days)::int as days, (select count(*) from blocks)::int as blocks, (select count(*) from sets)::int as sets`;

    await applyMigrationsFrom(sql, DAILY_NUMBERS_MIGRATION);

    const after = await sql`select (select count(*) from profiles)::int as profiles, (select count(*) from programs)::int as programs, (select count(*) from days)::int as days, (select count(*) from blocks)::int as blocks, (select count(*) from sets)::int as sets`;
    assert.deepEqual(after, before, "no existing row is touched");
    const [set] = await sql<Array<{ load_value: number; reps: number }>>`select load_value, reps from sets where user_id=${other}::uuid`;
    assert.deepEqual({ load: Number(set.load_value), reps: set.reps }, { load: 135, reps: 6 });
    await assertDailyTables(sql);
    for (const table of DAILY_TABLES) assert.equal((await sql.unsafe(`select count(*)::int as count from public.${table}`))[0].count, 0, `${table} starts empty`);
    await assertConstraints(sql);
  }, { migrationsBefore: DAILY_NUMBERS_MIGRATION });
});
