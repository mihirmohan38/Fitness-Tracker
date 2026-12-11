import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import {
  adjustWeek,
  getBlock,
  getExport,
  getToday,
  getWeekSchedule,
  mutateBlock,
  mutateDayWorkouts,
  type ProductionQueryLabel,
} from "@/lib/server/production-data";

import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const options = { skip: !hasPostgresTestDatabase() };
const originalTestToday = process.env.TRAINING_LOG_TEST_TODAY;
process.env.TRAINING_LOG_TEST_TODAY = "2026-09-01";
test.after(() => {
  if (originalTestToday === undefined) delete process.env.TRAINING_LOG_TEST_TODAY;
  else process.env.TRAINING_LOG_TEST_TODAY = originalTestToday;
});

async function seed(sql: Sql): Promise<void> {
  await sql`
    insert into programs (id,name,version,starts_on,plan_json,active)
    values (
      ${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},
      ${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true
    )
  `;
}

async function dayState(sql: Sql, date: string): Promise<string> {
  const [row] = await sql`
    select jsonb_build_object(
      'day',to_jsonb(d),
      'blocks',(
        select coalesce(jsonb_agg(to_jsonb(b) order by b.id),'[]'::jsonb)
        from blocks b where b.day_id=d.id
      ),
      'sets',(
        select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb)
        from sets s join blocks b on b.id=s.block_id where b.day_id=d.id
      ),
      'activities',(
        select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb)
        from activities a join blocks b on b.id=a.block_id where b.day_id=d.id
      )
    ) as state
    from days d where d.date=${date}::date
  ` as Array<{ state: unknown }>;
  return JSON.stringify(row?.state ?? null);
}

function tracked(sql: Sql, statements: string[]): ProductionRootSql {
  const base = sql as unknown as ProductionRootSql;
  const wrap = (source: ProductionQuerySql): ProductionQuerySql => {
    const proxy = (async (template: TemplateStringsArray, ...parameters: readonly unknown[]) => {
      statements.push(template.join("$value"));
      return source(template, ...parameters);
    }) as ProductionQuerySql;
    proxy.array = source.array.bind(source);
    return proxy;
  };
  const root = wrap(base) as ProductionRootSql;
  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>): Promise<T> => base.begin((transaction) => run(wrap(transaction)));
  return root;
}

function assertReadOnly(statements: string[]): void {
  assert.equal(statements.length, 3);
  assert.ok(statements.every((statement) => !/\b(insert|update|delete|merge|truncate|begin)\b/i.test(statement)));
}

test("Postgres adds and removes an untouched workout on a recovery day", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const date = "2026-09-16";
    const before = await getToday(TEST_USER_ID, date, { sql });
    assert.equal(before.mainBlock?.blockKey, "recovery");
    assert.ok(before.workoutLibrary.some((workout) => workout.key === "upper_a"));

    const added = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 0,
      operation: { type: "add", workoutKey: "upper_a" },
    }, { sql });
    const extra = added.optionalBlocks.find((block) => block.blockKey === "upper_a");
    assert.ok(extra);
    assert.equal(extra.required, false);
    assert.equal(extra.dayProvenance.kind, "added");
    assert.equal(added.progress.requiredTotal, before.progress.requiredTotal);
    assert.equal(added.dayWorkoutRevision, 1);
    assert.equal((await sql`select count(*)::int as count from blocks where id=${extra.id}`)[0].count, 1);

    const removed = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 1,
      operation: { type: "remove_added", slotId: extra.daySlotId },
    }, { sql });
    assert.equal(removed.dayWorkoutRevision, 2);
    assert.equal(removed.dayWorkoutPrescription, null);
    assert.equal(removed.optionalBlocks.some((block) => block.blockKey === "upper_a"), false);
    assert.equal((await sql`select count(*)::int as count from blocks where id=${extra.id}`)[0].count, 0);
  });
});

test("Postgres locks week swaps while a one-day workout edit is active", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const date = "2026-09-09";
    const edited = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 0,
      operation: { type: "add", workoutKey: "upper_a" },
    }, { sql });
    const added = edited.optionalBlocks.find((block) => block.blockKey === "upper_a")!;
    const schedule = await getWeekSchedule(TEST_USER_ID, "2026-09-06", { sql });
    assert.equal(schedule.days.find((day) => day.date === date)?.unavailableReason, "day_edited");
    await assert.rejects(
      adjustWeek(TEST_USER_ID, { action: "swap", weekStart: "2026-09-06", fromDate: date, toDate: "2026-09-10", expectedRevision: 0 }, { sql }),
      /one-day workout edit/,
    );

    await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 1,
      operation: { type: "remove_added", slotId: added.daySlotId },
    }, { sql });
    assert.equal((await getWeekSchedule(TEST_USER_ID, "2026-09-06", { sql })).days.find((day) => day.date === date)?.canSwap, true);
  });
});

test("Postgres replaces and restores required work with provenance and stale-write safety", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const date = "2026-09-14";
    const before = await getToday(TEST_USER_ID, date, { sql });
    assert.equal(before.mainBlock?.blockKey, "upper_a");
    const requiredTotal = before.progress.requiredTotal;

    const replaced = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 0,
      operation: { type: "replace", slotId: "upper_a", workoutKey: "upper_b" },
    }, { sql });
    assert.equal(replaced.mainBlock?.blockKey, "upper_b");
    assert.equal(replaced.mainBlock?.daySlotId, "upper_a");
    assert.deepEqual(replaced.mainBlock?.dayProvenance.kind, "replacement");
    assert.equal(replaced.progress.requiredTotal, requiredTotal);
    const exported = await getExport(TEST_USER_ID, { sql });
    const exportedDay = exported.days.find((item) => item.date === date)!;
    assert.equal(exportedDay.workoutPrescription?.slots.find((slot) => slot.slotId === "upper_a")?.provenance.kind, "replacement");
    const persisted = await dayState(sql, date);

    await assert.rejects(
      mutateDayWorkouts(TEST_USER_ID, date, {
        expectedRevision: 0,
        operation: { type: "restore", slotId: "upper_a" },
      }, { sql }),
      /This day changed/,
    );
    assert.equal(await dayState(sql, date), persisted);

    const restored = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 1,
      operation: { type: "restore", slotId: "upper_a" },
    }, { sql });
    assert.equal(restored.mainBlock?.blockKey, "upper_a");
    assert.equal(restored.mainBlock?.dayProvenance.kind, "prescribed");
    assert.equal(restored.progress.requiredTotal, requiredTotal);
  });
});

test("Postgres locks day workout identity after a frozen session exists", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const date = "2026-09-16";
    const added = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 0,
      operation: { type: "add", workoutKey: "upper_a" },
    }, { sql });
    const extra = added.optionalBlocks.find((block) => block.blockKey === "upper_a");
    assert.ok(extra);
    await mutateBlock(TEST_USER_ID, extra.id, { action: "start" }, { sql });
    const before = await dayState(sql, date);

    await assert.rejects(
      mutateDayWorkouts(TEST_USER_ID, date, {
        expectedRevision: 1,
        operation: { type: "remove_added", slotId: extra.daySlotId },
      }, { sql }),
      /started and can no longer be changed/,
    );
    assert.equal(await dayState(sql, date), before);
  });
});

test("Today and block detail remain three read-only queries with a day override", options, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seed(sql);
    const date = "2026-09-14";
    const replaced = await mutateDayWorkouts(TEST_USER_ID, date, {
      expectedRevision: 0,
      operation: { type: "replace", slotId: "upper_a", workoutKey: "upper_b" },
    }, { sql });
    const blockId = replaced.mainBlock!.id;
    const before = await dayState(sql, date);

    const todayStatements: string[] = [];
    const todayLabels: ProductionQueryLabel[] = [];
    const today = await getToday(TEST_USER_ID, date, {
      sql: tracked(sql, todayStatements),
      onQuery: (label) => todayLabels.push(label),
    });
    assert.equal(today.mainBlock?.blockKey, "upper_b");
    assert.deepEqual(todayLabels, ["bulk-state", "current-evidence", "bulk-prior-evidence"]);
    assertReadOnly(todayStatements);

    const blockStatements: string[] = [];
    const blockLabels: ProductionQueryLabel[] = [];
    const detail = await getBlock(TEST_USER_ID, blockId, {
      sql: tracked(sql, blockStatements),
      onQuery: (label) => blockLabels.push(label),
    });
    assert.equal(detail.block.blockKey, "upper_b");
    assert.equal(detail.block.daySlotId, "upper_a");
    assert.deepEqual(blockLabels, ["block-context", "current-evidence", "exercise-memory"]);
    assertReadOnly(blockStatements);
    assert.equal(await dayState(sql, date), before);
  });
});
