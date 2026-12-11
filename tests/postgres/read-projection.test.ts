import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import {
  getExport,
  getHistory,
  getToday,
  getWeeklyReport,
  mutateBlock,
  type ProductionQueryLabel,
} from "@/lib/server/production-data";

import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const writeLabels = new Set<ProductionQueryLabel>([
  "program-seed",
  "day-write",
  "mutation",
]);

async function seedProgram(sql: Sql): Promise<void> {
  await sql`
    insert into programs (id,name,version,starts_on,plan_json,active)
    values (
      ${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},
      ${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true
    )
    on conflict (user_id,id) do nothing
  `;
}

async function databaseSnapshot(sql: Sql): Promise<string> {
  const [row] = await sql`
    select jsonb_build_object(
      'programs',(select coalesce(jsonb_agg(to_jsonb(p) order by p.id),'[]'::jsonb) from programs p),
      'days',(select coalesce(jsonb_agg(to_jsonb(d) order by d.id),'[]'::jsonb) from days d),
      'blocks',(select coalesce(jsonb_agg(to_jsonb(b) order by b.id),'[]'::jsonb) from blocks b),
      'sets',(select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) from sets s),
      'activities',(select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) from activities a),
      'week_adjustments',(select coalesce(jsonb_agg(to_jsonb(w) order by w.program_id,w.week_start),'[]'::jsonb) from week_adjustments w)
    ) as state
  ` as Array<{ state: unknown }>;
  return JSON.stringify(row?.state);
}

function trackedSql(sql: Sql, statements: string[]): ProductionRootSql {
  const base = sql as unknown as ProductionRootSql;
  const wrap = (source: ProductionQuerySql): ProductionQuerySql => {
    const tracked = (async (template: TemplateStringsArray, ...parameters: readonly unknown[]) => {
      statements.push(template.join("$parameter"));
      return source(template, ...parameters);
    }) as ProductionQuerySql;
    tracked.array = source.array.bind(source);
    return tracked;
  };
  const root = wrap(base) as ProductionRootSql;
  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>): Promise<T> => {
    statements.push("begin");
    return base.begin((transaction) => run(wrap(transaction)));
  };
  return root;
}

function assertReadOnly(labels: ProductionQueryLabel[], statements: string[]): void {
  assert.deepEqual(labels.filter((label) => writeLabels.has(label)), []);
  assert.deepEqual(statements.filter((statement) => /\b(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(statement)), []);
  assert.equal(statements.includes("begin"), false);
}

async function recordDays(sql: Sql, count: number): Promise<string[]> {
  const dates: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const date = new Date(Date.UTC(2026, 8, 6 + index)).toISOString().slice(0, 10);
    const today = await getToday(TEST_USER_ID, date, { sql });
    const block = [today.mainBlock, ...today.laterBlocks, ...today.optionalBlocks, ...today.completedBlocks].find(Boolean);
    assert.ok(block);
    await mutateBlock(TEST_USER_ID, block.id, { action: "skip" }, { sql });
    dates.push(date);
  }
  return dates;
}

test("History query count is independent of page size and reads never mutate", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    await recordDays(sql, 20);
    const [priorUpper] = await sql`
      select b.id from blocks b join days d on d.id=b.day_id
      where d.date='2026-09-07'::date and b.block_key='upper_a'
    ` as Array<{ id: string }>;
    const [currentUpper] = await sql`
      select b.id from blocks b join days d on d.id=b.day_id
      where d.date='2026-09-14'::date and b.block_key='upper_a'
    ` as Array<{ id: string }>;
    assert.ok(priorUpper && currentUpper);
    await sql`update blocks set status='complete',completed_at='2026-09-07T13:00:00Z' where id=${priorUpper.id}`;
    await sql`update blocks set status='in_progress',started_at='2026-09-14T13:00:00Z' where id=${currentUpper.id}`;
    await sql`
      insert into sets (block_id,exercise_key,set_number,load_mode,load_value,load_unit,reps,rir,details_json,completed_at)
      values
        (${priorUpper.id},'bench_press',1,'external_weight',140,'lb',6,1,'{}'::jsonb,'2026-09-07T12:00:00Z'),
        (${currentUpper.id},'bench_press',1,'external_weight',150,'lb',5,1,'{}'::jsonb,'2026-09-14T12:00:00Z')
    `;
    const before = await databaseSnapshot(sql);

    const oneLabels: ProductionQueryLabel[] = [];
    const oneStatements: string[] = [];
    const one = await getHistory(TEST_USER_ID, { limit: 1, offset: 0 }, { sql: trackedSql(sql, oneStatements), onQuery: (label) => oneLabels.push(label) });
    assert.equal(one.days.length, 1);

    const twentyLabels: ProductionQueryLabel[] = [];
    const twentyStatements: string[] = [];
    const twenty = await getHistory(TEST_USER_ID, { limit: 20, offset: 0 }, { sql: trackedSql(sql, twentyStatements), onQuery: (label) => twentyLabels.push(label) });
    assert.equal(twenty.days.length, 20);
    assert.equal(twenty.nextOffset, null);
    const currentMonday = twenty.days.find((day) => day.date === "2026-09-14")!;
    const currentUpperBlock = currentMonday.blocks.find((block) => block.blockKey === "upper_a")!;
    assert.equal(currentUpperBlock.actual.sets[0]?.loadValue, 150);
    assert.equal(currentUpperBlock.previousPerformance?.date, "2026-09-07");
    assert.equal(currentUpperBlock.previousPerformance?.sets[0]?.loadValue, 140);
    assert.equal(currentUpperBlock.prescription.activities.find((activity) => activity.key === "bench_press")?.baseline?.suggested.loadValue, 140);
    assert.equal(oneLabels.length, 4);
    assert.equal(twentyLabels.length, oneLabels.length);
    assertReadOnly(oneLabels, oneStatements);
    assertReadOnly(twentyLabels, twentyStatements);
    assert.equal(await databaseSnapshot(sql), before);

    const detailLabels: ProductionQueryLabel[] = [];
    const detailStatements: string[] = [];
    const detail = await getHistory(TEST_USER_ID, { date: twenty.days[0]!.date }, { sql: trackedSql(sql, detailStatements), onQuery: (label) => detailLabels.push(label) });
    assert.equal(detail.days.length, 1);
    assert.equal(detailLabels.length, 3);
    assertReadOnly(detailLabels, detailStatements);
    assert.equal(await databaseSnapshot(sql), before);

    const absentLabels: ProductionQueryLabel[] = [];
    const absentStatements: string[] = [];
    const absent = await getHistory(TEST_USER_ID, { date: "2026-10-17" }, { sql: trackedSql(sql, absentStatements), onQuery: (label) => absentLabels.push(label) });
    assert.deepEqual(absent, { days: [], nextOffset: null });
    assert.deepEqual(absentLabels, ["bulk-state"]);
    assertReadOnly(absentLabels, absentStatements);
    assert.equal(await databaseSnapshot(sql), before);
  });
});

test("Weekly Review uses three reads for one or fourteen virtual days and creates no rows", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const before = await databaseSnapshot(sql);

    const oneLabels: ProductionQueryLabel[] = [];
    const oneStatements: string[] = [];
    const one = await getWeeklyReport(TEST_USER_ID, "2026-09-06", "2026-09-06", { sql: trackedSql(sql, oneStatements), onQuery: (label) => oneLabels.push(label) });
    assert.equal(one.sessions.length, 1);
    assert.ok(one.sessions[0]!.blocks.length > 0);

    const fourteenLabels: ProductionQueryLabel[] = [];
    const fourteenStatements: string[] = [];
    const fourteen = await getWeeklyReport(TEST_USER_ID, "2026-09-06", "2026-09-19", { sql: trackedSql(sql, fourteenStatements), onQuery: (label) => fourteenLabels.push(label) });
    assert.equal(fourteen.sessions.length, 14);
    assert.ok(fourteen.sessions.every((session) => session.blocks.length > 0));
    assert.equal(oneLabels.length, 3);
    assert.equal(fourteenLabels.length, oneLabels.length);
    assertReadOnly(oneLabels, oneStatements);
    assertReadOnly(fourteenLabels, fourteenStatements);
    assert.equal(await databaseSnapshot(sql), before);
  });
});

test("Weekly Review preserves adjusted-week provenance in the bulk projection", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    await sql`
      insert into week_adjustments (program_id,week_start,mapping_json,revision,updated_at)
      values (
        ${blockOnePlan.id},'2026-09-13'::date,
        ${JSON.stringify({
          "2026-09-14": { originDate: "2026-09-16" },
          "2026-09-16": { originDate: "2026-09-14" },
        })}::jsonb,
        1,'2026-09-13T12:00:00Z'
      )
    `;
    const before = await databaseSnapshot(sql);
    const labels: ProductionQueryLabel[] = [];
    const statements: string[] = [];

    const report = await getWeeklyReport(TEST_USER_ID, "2026-09-13", "2026-09-19", { sql: trackedSql(sql, statements), onQuery: (label) => labels.push(label) });
    const mondayRecovery = report.sessions.find((day) => day.date === "2026-09-14")!.blocks.find((block) => block.blockKey === "recovery")!;
    const wednesdayUpper = report.sessions.find((day) => day.date === "2026-09-16")!.blocks.find((block) => block.blockKey === "upper_a")!;
    assert.equal(mondayRecovery.schedule.plannedDate, "2026-09-16");
    assert.equal(mondayRecovery.schedule.adjusted, true);
    assert.equal(wednesdayUpper.schedule.plannedDate, "2026-09-14");
    assert.equal(wednesdayUpper.schedule.adjusted, true);
    assert.equal(labels.length, 3);
    assertReadOnly(labels, statements);
    assert.equal(await databaseSnapshot(sql), before);
  });
});

test("Export stays at six reads as stored history grows and does not mutate", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const emptyLabels: ProductionQueryLabel[] = [];
    const emptyStatements: string[] = [];
    const emptyBefore = await databaseSnapshot(sql);
    const empty = await getExport(TEST_USER_ID, { sql: trackedSql(sql, emptyStatements), onQuery: (label) => emptyLabels.push(label) });
    assert.equal(empty.days.length, 0);
    assert.equal(emptyLabels.length, 6);
    assertReadOnly(emptyLabels, emptyStatements);
    assert.equal(await databaseSnapshot(sql), emptyBefore);

    await recordDays(sql, 20);
    const populatedBefore = await databaseSnapshot(sql);
    const populatedLabels: ProductionQueryLabel[] = [];
    const populatedStatements: string[] = [];
    const populated = await getExport(TEST_USER_ID, { sql: trackedSql(sql, populatedStatements), onQuery: (label) => populatedLabels.push(label) });
    assert.equal(populated.days.length, 20);
    assert.equal(populatedLabels.length, emptyLabels.length);
    assertReadOnly(populatedLabels, populatedStatements);
    assert.equal(await databaseSnapshot(sql), populatedBefore);
  });
});
