import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { blockOnePlan } from "@/data/block-1";
import type { SetWriteInput } from "@/lib/contracts";
import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import { getToday, mutateBlock, writeSet } from "@/lib/server/production-data";

import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

/**
 * Statement budgets for the saves a workout makes, counted as database round
 * trips (`begin` included). Each budget is the current count: a change that
 * needs more must raise it here on purpose. The cardinality checks keep every
 * save independent of how many blocks a day has or how many sets a workout
 * already holds.
 */
const BUDGET = {
  startWorkout: 17,
  newSet: 3,
  editSet: 5,
  finishWorkout: 6,
} as const;

const MONDAY = "2026-09-07"; // Three planned blocks.
const TUESDAY = "2026-09-08"; // Five planned blocks.

async function seedProgram(sql: Sql): Promise<void> {
  await sql`
    insert into programs (id,name,version,starts_on,plan_json,active)
    values (${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true)
  `;
}

function countingSql(sql: Sql, statements: string[]): ProductionRootSql {
  const base = sql as unknown as ProductionRootSql;
  const wrap = (source: ProductionQuerySql): ProductionQuerySql => {
    const counted = (async (template: TemplateStringsArray, ...parameters: readonly unknown[]) => {
      statements.push(template.join("$parameter"));
      return source(template, ...parameters);
    }) as ProductionQuerySql;
    counted.array = source.array.bind(source);
    return counted;
  };
  const root = wrap(base) as ProductionRootSql;
  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>): Promise<T> => {
    statements.push("begin");
    return base.begin((transaction) => run(wrap(transaction)));
  };
  return root;
}

async function statementsFor(sql: Sql, run: (options: { sql: ProductionRootSql }) => Promise<unknown>): Promise<string[]> {
  const statements: string[] = [];
  await run({ sql: countingSql(sql, statements) });
  return statements;
}

function benchSet(blockId: string, setNumber: number): SetWriteInput {
  return { blockId, exerciseKey: "bench_press", setNumber, loadMode: "external_weight", loadValue: 60, loadUnit: "kg", reps: 8, rir: 2, completed: true };
}

async function mainBlockId(sql: Sql, date: string): Promise<string> {
  const day = await getToday(TEST_USER_ID, date, { sql });
  assert.ok(day.mainBlock, `${date} has a main block`);
  return day.mainBlock.id;
}

test("starting a workout stays within budget whatever the number of blocks on the day", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const monday = await mainBlockId(sql, MONDAY);
    const tuesday = await mainBlockId(sql, TUESDAY);

    const mondayStart = await statementsFor(sql, (options) => mutateBlock(TEST_USER_ID, monday, { action: "start" }, options));
    const tuesdayStart = await statementsFor(sql, (options) => mutateBlock(TEST_USER_ID, tuesday, { action: "start" }, options));

    assert.ok(mondayStart.length <= BUDGET.startWorkout, `start used ${mondayStart.length} statements`);
    assert.equal(tuesdayStart.length, mondayStart.length, "a day with five blocks costs the same as a day with three");
    const [{ stored }] = await sql`select count(*)::int as stored from blocks where day_id=${`day_${TUESDAY}`}` as Array<{ stored: number }>;
    assert.equal(stored, blockOnePlan.schedule.tuesday.length, "every planned block on the day is stored");
  });
});

test("recording and editing a set stay within budget however many sets the workout holds", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const blockId = await mainBlockId(sql, MONDAY);
    await mutateBlock(TEST_USER_ID, blockId, { action: "start" }, { sql });

    let firstSetId = 0;
    const first = await statementsFor(sql, async (options) => { firstSetId = (await writeSet(TEST_USER_ID, benchSet(blockId, 1), options)).set.id; });
    for (let setNumber = 2; setNumber < 10; setNumber += 1) await writeSet(TEST_USER_ID, benchSet(blockId, setNumber), { sql });
    const tenth = await statementsFor(sql, (options) => writeSet(TEST_USER_ID, benchSet(blockId, 10), options));
    const edit = await statementsFor(sql, (options) => writeSet(TEST_USER_ID, { id: firstSetId, restSeconds: 120 }, options));

    assert.ok(first.length <= BUDGET.newSet, `a new set used ${first.length} statements`);
    assert.equal(tenth.length, first.length, "the tenth set costs the same as the first");
    assert.ok(edit.length <= BUDGET.editSet, `editing a set used ${edit.length} statements`);
  });
});

test("finishing a workout stays within budget however many sets it holds", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await seedProgram(sql);
    const shortWorkout = await mainBlockId(sql, MONDAY);
    const longWorkout = await mainBlockId(sql, "2026-09-14");
    await mutateBlock(TEST_USER_ID, shortWorkout, { action: "start" }, { sql });
    await mutateBlock(TEST_USER_ID, longWorkout, { action: "start" }, { sql });
    await writeSet(TEST_USER_ID, benchSet(shortWorkout, 1), { sql });
    for (let setNumber = 1; setNumber <= 10; setNumber += 1) await writeSet(TEST_USER_ID, benchSet(longWorkout, setNumber), { sql });

    const short = await statementsFor(sql, (options) => mutateBlock(TEST_USER_ID, shortWorkout, { action: "complete" }, options));
    const long = await statementsFor(sql, (options) => mutateBlock(TEST_USER_ID, longWorkout, { action: "complete" }, options));

    assert.ok(short.length <= BUDGET.finishWorkout, `finish used ${short.length} statements`);
    assert.equal(long.length, short.length, "finishing after ten sets costs the same as after one");
  });
});
