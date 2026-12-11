import assert from "node:assert/strict";
import test from "node:test";
import type { Sql } from "postgres";
import { blockOnePlan } from "@/data/block-1";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import { getBlock, getToday, getHistory, getProgram, getWeeklyReport, getWeekSchedule, modifyPrescription, mutateBlock, writeActivity, writeSet, type ProductionQueryLabel } from "@/lib/server/production-data";
import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const options = { skip: !hasPostgresTestDatabase() };
async function seed(sql: Sql) {
  await sql`insert into programs(id,name,version,starts_on,plan_json,active) values (${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true)`;
}
async function snapshot(sql: Sql) {
  const [row] = await sql`select jsonb_build_object(
    'programs',(select jsonb_agg(to_jsonb(p) order by id) from programs p),
    'days',(select jsonb_agg(to_jsonb(d) order by id) from days d),
    'blocks',(select jsonb_agg(to_jsonb(b) order by id) from blocks b),
    'sets',(select jsonb_agg(to_jsonb(s) order by id) from sets s),
    'activities',(select jsonb_agg(to_jsonb(a) order by id) from activities a),
    'weeks',(select jsonb_agg(to_jsonb(w) order by program_id,week_start) from week_adjustments w)) as state`;
  return JSON.stringify(row.state);
}
function tracked(sql: Sql, statements: string[]): ProductionRootSql {
  const base = sql as unknown as ProductionRootSql;
  const wrap = (source: ProductionQuerySql): ProductionQuerySql => {
    const proxy = (async (template: TemplateStringsArray, ...parameters: readonly unknown[]) => { statements.push(template.join("$value")); return source(template, ...parameters); }) as ProductionQuerySql;
    proxy.array = source.array.bind(source); return proxy;
  };
  const root = wrap(base) as ProductionRootSql;
  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>) => {
    statements.push("begin");
    const result = await base.begin((transaction) => run(wrap(transaction)));
    statements.push("commit"); return result;
  };
  return root;
}
function readOnly(statements: string[], count: number) {
  assert.equal(statements.length, count);
  assert.ok(statements.every((statement) => !/\b(insert|update|delete|merge|truncate|begin)\b/i.test(statement)));
}

test("block GET has three pure queries at small and dense history/library cardinality", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    await mutateBlock(TEST_USER_ID, "2026-09-14_upper_a", { action: "start" }, { sql });
    const read = async () => {
      const before = await snapshot(sql); const statements: string[] = []; const labels: ProductionQueryLabel[] = [];
      const result = await getBlock(TEST_USER_ID, "2026-09-14_upper_a", { sql: tracked(sql, statements), onQuery: (label) => labels.push(label) });
      readOnly(statements, 3);
      assert.deepEqual(labels, ["block-context", "current-evidence", "exercise-memory"]);
      assert.equal(await snapshot(sql), before); return result.block;
    };
    await read();
    await sql`insert into days(id,date,program_id) select 'old-'||n, date '2026-09-01'-n,${blockOnePlan.id} from generate_series(1,730) n`;
    await sql`insert into blocks(id,day_id,block_key,status) select 'block-'||n,'old-'||n,'upper_a','complete' from generate_series(1,730) n`;
    await sql`insert into sets(block_id,exercise_key,set_number,load_mode,load_value,load_unit,reps,completed_at)
      select 'block-'||n,'bench_press',s,'external_weight',100+s,'lb',6,timestamp '2026-09-01'-n*interval '1 day' from generate_series(1,730) n cross join generate_series(1,4) s`;
    const block = await read();
    assert.equal(block.exerciseMemory!.bench_press.lastExposure!.sets.length, 4);
    // Change only fixture cardinality between measurements: same block shape with one known exercise.
    const small = structuredClone(blockOnePlan);
    for (const item of [...Object.values(small.schedule).flat(), ...(small.lowerVariants ?? [])]) item.activities = item.activities.filter((activity) => activity.type !== "exercise" || activity.key === "bench_press");
    await sql`update programs set plan_json=${JSON.stringify(small)}::jsonb where id=${small.id}`;
    await sql`update blocks set session_prescription_json=null where id='2026-09-14_upper_a'`;
    const sparse = await read();
    assert.equal(sparse.exerciseLibrary!.length, 1);
  });
});

test("program and week GETs are read-only with fixed query budgets", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    for (const populated of [false, true]) {
      if (populated) await mutateBlock(TEST_USER_ID, "2026-09-14_upper_a", { action: "start" }, { sql });
      const before = await snapshot(sql); const statements: string[] = [];
      await getProgram(TEST_USER_ID, { sql: tracked(sql, statements) }); readOnly(statements, 1);
      statements.length = 0;
      await getWeekSchedule(TEST_USER_ID, "2026-09-13", { sql: tracked(sql, statements) }); readOnly(statements, 3);
      assert.equal(await snapshot(sql), before);
    }
  });
});

test("Postgres writes commit snapshots and deltas without post-commit hydration", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const id = "2026-09-14_upper_a";
    await mutateBlock(TEST_USER_ID, id, { action: "start" }, { sql });
    const [block] = await sql`select * from blocks where id=${id}`;
    assert.equal(block.session_prescription_json.sourceProgram.id, blockOnePlan.id);
    const statements: string[] = []; const repository = { sql: tracked(sql, statements) };
    const input = { blockId: id, exerciseKey: "bench_press", setNumber: 1, loadMode: "external_weight" as const, loadValue: 100, loadUnit: "lb" as const, reps: 6, completed: true };
    const first = await writeSet(TEST_USER_ID, input, repository);
    assert.equal("block" in first, false); assert.equal(statements.at(-1), "commit");
    assert.equal(statements.some((statement) => statement.includes("exposure_rank")), false);
    const retry = await writeSet(TEST_USER_ID, input, repository); assert.equal(retry.set.id, first.set.id);
    const warmup = await writeActivity(TEST_USER_ID, { blockId: id, activityKey: "warmup", status: "complete", durationSeconds: 60 }, repository);
    assert.equal("block" in warmup, false); assert.equal(statements.at(-1), "commit");
    const replacement = await modifyPrescription(TEST_USER_ID, id, { expectedRevision: 0, operation: { type: "replace", slotId: "bench_press", exerciseKey: "hack_squat", prescription: { sets: { min: 2, max: 2 } } } }, repository);
    assert.equal(replacement.prescriptionRevision, 1); assert.equal(statements.at(-1), "commit");
    const before = await snapshot(sql);
    await assert.rejects(modifyPrescription(TEST_USER_ID, id, { expectedRevision: 0, operation: { type: "skip", slotId: "bench_press" } }, { sql }), /another tab/);
    assert.equal(await snapshot(sql), before);
    await sql`update programs set active=false`;
    statements.length = 0;
    const corrected = await writeSet(TEST_USER_ID, { id: first.set.id, loadValue: 105 }, repository);
    assert.equal(corrected.set.exerciseKey, "bench_press");
    assert.ok(statements.findIndex((statement) => statement.includes("from blocks")) < statements.findIndex((statement) => statement.includes("select * from sets") && statement.includes("for update")));
    const edited = await writeActivity(TEST_USER_ID, { id: warmup.activity.id, blockId: id, activityKey: "warmup", status: "partial" }, { sql });
    assert.equal(edited.activity.completedAt, warmup.activity.completedAt);
    assert.equal((await getBlock(TEST_USER_ID, id, { sql })).block.sessionPrescription!.slots.find((slot) => slot.slotId === "bench_press")!.effective.key, "hack_squat");
  });
});

test("Postgres memory excludes today and drafts and compares original kg/lb values", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    for (const date of ["2026-09-07", "2026-09-14", "2026-09-21"]) await mutateBlock(TEST_USER_ID, `${date}_upper_a`, { action: "start" }, { sql });
    const save = (date: string, setNumber: number, loadValue: number, loadUnit: "lb" | "kg" = "lb", completed = true) => writeSet(TEST_USER_ID, { blockId: `${date}_upper_a`, exerciseKey: "bench_press", setNumber, loadMode: "external_weight", loadValue, loadUnit, reps: 6, completed }, { sql });
    await save("2026-09-07", 1, 70, "kg");
    for (const [index, value] of [100, 110, 105].entries()) await save("2026-09-14", index + 1, value);
    await save("2026-09-14", 4, 999, "lb", false); await save("2026-09-21", 1, 999);
    const memory = (await getBlock(TEST_USER_ID, "2026-09-21_upper_a", { sql })).block.exerciseMemory!.bench_press;
    assert.deepEqual(memory.lastExposure!.sets.map((set) => set.loadValue), [100, 110, 105]);
    assert.equal(memory.record!.date, "2026-09-07"); assert.equal(memory.record!.set.loadUnit, "kg"); assert.equal(memory.record!.set.loadValue, 70);
  });
});

test("Postgres retains a stored lower variant when an earlier completion is corrected", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    await mutateBlock(TEST_USER_ID, "2026-09-06_lower_a", { action: "complete" }, { sql });
    await mutateBlock(TEST_USER_ID, "2026-09-13_lower_b", { action: "start" }, { sql });
    await mutateBlock(TEST_USER_ID, "2026-09-06_lower_a", { action: "partial" }, { sql });
    assert.equal((await getToday(TEST_USER_ID, "2026-09-13", { sql })).mainBlock!.blockKey, "lower_b");
    assert.equal((await getToday(TEST_USER_ID, "2026-09-13", { sql })).weekSchedule.days[0].movableBundle!.mainBlockKey, "lower_b");
    const statements: string[] = [];
    const before = await snapshot(sql);
    assert.equal((await getWeekSchedule(TEST_USER_ID, "2026-09-13", { sql: tracked(sql, statements) })).days[0].focus, "Lower B");
    readOnly(statements, 3);
    assert.equal(await snapshot(sql), before);
    assert.equal((await getHistory(TEST_USER_ID, { date: "2026-09-13" }, { sql })).days[0].blocks[0].blockKey, "lower_b");
  });
});

test("Postgres Today and Review preserve old program context after later activation", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const id = "2026-09-14_upper_a";
    await mutateBlock(TEST_USER_ID, id, { action: "start" }, { sql });
    const future = structuredClone(blockOnePlan); future.id = "next-program"; future.version = "next"; future.startsOn = "2027-01-03";
    await sql`update programs set active=false`;
    await sql`insert into programs(id,name,version,starts_on,plan_json,active) values (${future.id},${future.name},${future.version},${future.startsOn},${JSON.stringify(future)}::jsonb,true)`;
    const today = await getToday(TEST_USER_ID, "2026-09-14", { sql });
    assert.equal(today.program.id, blockOnePlan.id); assert.equal(today.weekSchedule.program.id, blockOnePlan.id);
    const review = await getWeeklyReport(TEST_USER_ID, "2026-09-14", "2026-09-14", { sql });
    assert.equal(review.sessions[0].blocks[0].id, id); assert.equal(review.program.id, blockOnePlan.id);
  });
});
