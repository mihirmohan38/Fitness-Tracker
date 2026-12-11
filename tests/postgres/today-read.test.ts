import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import {
  getToday,
  mutateBlock,
  type ProductionQueryLabel,
} from "@/lib/server/production-data";

import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

async function seedProgram(sql: Sql): Promise<void> {
  await sql`
    insert into programs (id,name,version,starts_on,plan_json,active)
    values (
      ${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},
      ${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true
    )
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

function assertReadOnly(statements: string[]): void {
  assert.deepEqual(
    statements.filter((statement) => /\b(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(statement)),
    [],
  );
  assert.equal(statements.includes("begin"), false);
}

test("Today is three read-only queries before and after materialization", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const virtualBefore = await databaseSnapshot(sql);
    const virtualLabels: ProductionQueryLabel[] = [];
    const virtualStatements: string[] = [];
    const previous = await getToday(TEST_USER_ID, "2026-09-07", {
      sql: trackedSql(sql, virtualStatements),
      onQuery: (label) => virtualLabels.push(label),
    });
    assert.ok(previous.mainBlock);
    assert.deepEqual(virtualLabels, ["bulk-state", "current-evidence", "bulk-prior-evidence"]);
    assertReadOnly(virtualStatements);
    assert.equal(await databaseSnapshot(sql), virtualBefore);

    await mutateBlock(TEST_USER_ID, previous.mainBlock.id, { action: "complete" }, { sql });
    await sql`
      insert into sets (
        block_id, exercise_key, set_number, load_mode, load_value,
        load_unit, reps, rir, details_json, completed_at
      ) values
        (${previous.mainBlock.id}, 'bench_press', 1, 'external_weight', 140, 'lb', 6, 1, '{}'::jsonb, '2026-09-07T12:00:00Z'),
        (${previous.mainBlock.id}, 'bench_press', 2, 'external_weight', 145, 'lb', 5, 1, '{}'::jsonb, '2026-09-07T12:05:00Z')
    `;

    const target = await getToday(TEST_USER_ID, "2026-09-14", { sql });
    assert.ok(target.mainBlock);
    await mutateBlock(TEST_USER_ID, target.mainBlock.id, { action: "start" }, { sql });
    await sql`
      insert into sets (
        block_id, exercise_key, set_number, load_mode, load_value,
        load_unit, reps, rir, details_json, completed_at
      ) values (
        ${target.mainBlock.id}, 'bench_press', 1, 'external_weight',
        150, 'lb', 5, 1, '{}'::jsonb, '2026-09-14T12:00:00Z'
      )
    `;

    const materializedBefore = await databaseSnapshot(sql);
    const labels: ProductionQueryLabel[] = [];
    const statements: string[] = [];
    const today = await getToday(TEST_USER_ID, "2026-09-14", {
      sql: trackedSql(sql, statements),
      onQuery: (label) => labels.push(label),
    });

    assert.deepEqual(labels, ["bulk-state", "current-evidence", "bulk-prior-evidence"]);
    assertReadOnly(statements);
    assert.equal(await databaseSnapshot(sql), materializedBefore);
    assert.equal(today.weekSchedule.days.length, 7);
    assert.equal(today.mainBlock?.actual.sets.length, 1);
    assert.equal(today.mainBlock?.actual.sets[0]?.loadValue, 150);
    assert.equal(today.mainBlock?.previousPerformance?.sets.length, 2);

    const bench = today.mainBlock?.prescription.activities.find(
      (activity) => activity.key === "bench_press",
    );
    assert.equal(bench?.baseline?.basis, "logged_actual");
    assert.equal(bench?.baseline?.suggested.loadValue, 145);
  });
});

test("Today continues the active regimen after its nominal program end", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const before = await databaseSnapshot(sql);
    const labels: ProductionQueryLabel[] = [];
    const statements: string[] = [];

    const today = await getToday(TEST_USER_ID, "2026-10-19", {
      sql: trackedSql(sql, statements),
      onQuery: (label) => labels.push(label),
    });

    assert.equal(today.program.weekNumber, 7);
    assert.equal(today.mainBlock?.blockKey, "upper_a");
    assert.equal(today.weekSchedule.weekStart, "2026-10-18");
    assert.deepEqual(labels, ["bulk-state", "current-evidence", "bulk-prior-evidence"]);
    assertReadOnly(statements);
    assert.equal(await databaseSnapshot(sql), before);

    const started = await mutateBlock(TEST_USER_ID, today.mainBlock!.id, { action: "start" }, { sql });
    assert.equal(started.mainBlock?.status, "in_progress");
  });
});
