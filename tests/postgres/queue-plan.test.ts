import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import type { ProductionQuerySql, ProductionRootSql } from "@/lib/server/production-database";
import { getBlock, getToday, getWeekSchedule, mutateBlock, publishProgram, type ProductionQueryLabel } from "@/lib/server/production-data";

import { customPlanInput } from "../fixtures/custom-plan";
import { queuePlanInput } from "../fixtures/queue-plan";
import { OTHER_USER_ID, TEST_USER_ID, createProfile, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const options = { skip: !hasPostgresTestDatabase() };

/** The owner profile (created by the migrations) and a second one, neither with a plan; "today" pinned to the given date. */
async function withProfiles(today: string, run: (sql: Sql) => Promise<void>): Promise<void> {
  process.env.TRAINING_LOG_TEST_TODAY = today;
  try {
    await withIsolatedPostgres(async ({ sql }) => {
      await createProfile(sql, OTHER_USER_ID, "other@example.test");
      await run(sql);
    });
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
}

async function complete(sql: Sql, userId: string, date: string): Promise<string> {
  process.env.TRAINING_LOG_TEST_TODAY = date;
  const block = (await getToday(userId, date, { sql })).mainBlock;
  assert.ok(block, `no open main workout on ${date}`);
  await mutateBlock(userId, block.id, { action: "start" }, { sql });
  await mutateBlock(userId, block.id, { action: "complete" }, { sql });
  return block.blockKey;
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

async function snapshot(sql: Sql): Promise<string> {
  const [row] = await sql`
    select jsonb_build_object(
      'programs',(select coalesce(jsonb_agg(to_jsonb(p) order by p.user_id,p.id),'[]'::jsonb) from programs p),
      'days',(select coalesce(jsonb_agg(to_jsonb(d) order by d.user_id,d.id),'[]'::jsonb) from days d),
      'blocks',(select coalesce(jsonb_agg(to_jsonb(b) order by b.user_id,b.id),'[]'::jsonb) from blocks b),
      'sets',(select coalesce(jsonb_agg(to_jsonb(s) order by s.id),'[]'::jsonb) from sets s),
      'activities',(select coalesce(jsonb_agg(to_jsonb(a) order by a.id),'[]'::jsonb) from activities a),
      'week_adjustments',(select coalesce(jsonb_agg(to_jsonb(w) order by w.user_id,w.program_id,w.week_start),'[]'::jsonb) from week_adjustments w)
    ) as state
  ` as Array<{ state: unknown }>;
  return JSON.stringify(row?.state);
}

/** Today's labelled statements, checked to be read-only and to leave every table unchanged. */
async function readTodayWithoutWriting(sql: Sql, userId: string, date: string): Promise<{ labels: ProductionQueryLabel[]; mainKey: string | undefined }> {
  const before = await snapshot(sql);
  const labels: ProductionQueryLabel[] = [];
  const statements: string[] = [];
  const today = await getToday(userId, date, { sql: trackedSql(sql, statements), onQuery: (label) => labels.push(label) });
  assert.deepEqual(statements.filter((statement) => /\b(?:insert|update|delete|merge|truncate|alter|drop|create)\b/i.test(statement)), []);
  assert.equal(statements.includes("begin"), false);
  assert.equal(await snapshot(sql), before);
  return { labels, mainKey: today.mainBlock?.blockKey };
}

test("Today on a queue plan is the same three read-only statements as on a weekly plan", options, () => withProfiles("2026-12-14", async (sql) => {
  await publishProgram(TEST_USER_ID, customPlanInput, { sql });
  await publishProgram(OTHER_USER_ID, queuePlanInput, { sql });
  const weekly = await readTodayWithoutWriting(sql, TEST_USER_ID, "2026-12-14");
  const empty = await readTodayWithoutWriting(sql, OTHER_USER_ID, "2026-12-14");
  assert.deepEqual(empty.labels, weekly.labels);
  assert.deepEqual(empty.labels, ["bulk-state", "current-evidence", "bulk-prior-evidence"]);
  assert.equal(empty.mainKey, "push");

  // A longer history adds rows, not statements.
  for (const [date, key] of [["2026-12-14", "push"], ["2026-12-15", "pull"], ["2026-12-16", "legs"], ["2026-12-17", "push"]] as const) {
    assert.equal(await complete(sql, OTHER_USER_ID, date), key);
  }
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-18";
  const populated = await readTodayWithoutWriting(sql, OTHER_USER_ID, "2026-12-18");
  assert.deepEqual(populated.labels, empty.labels);
  assert.equal(populated.mainKey, "pull");
}));

test("two profiles on queue plans move through their own queues", options, () => withProfiles("2026-12-14", async (sql) => {
  await publishProgram(TEST_USER_ID, queuePlanInput, { sql });
  await publishProgram(OTHER_USER_ID, queuePlanInput, { sql });
  assert.equal(await complete(sql, TEST_USER_ID, "2026-12-14"), "push");
  assert.equal(await complete(sql, TEST_USER_ID, "2026-12-15"), "pull");

  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-16";
  assert.equal((await getToday(TEST_USER_ID, "2026-12-16", { sql })).mainBlock?.blockKey, "legs");
  assert.equal((await getToday(OTHER_USER_ID, "2026-12-16", { sql })).mainBlock?.blockKey, "push", "another profile's completions do not count");
  assert.deepEqual((await getToday(OTHER_USER_ID, "2026-12-14", { sql })).completedBlocks, []);
  const otherWeek = await getWeekSchedule(OTHER_USER_ID, "2026-12-13", { sql });
  assert.deepEqual(otherWeek.days.map((day) => day.queue?.status), ["none", "none", "none", "next", "open", "open", "open"]);
  assert.deepEqual(otherWeek.days[3].queue?.blocks.map((block) => block.key), ["push"]);
}));

const asObject = (sql: Sql) => sql`update programs set plan_json = (plan_json #>> '{}')::jsonb where jsonb_typeof(plan_json) = 'string'`;
const asString = (sql: Sql) => sql`update programs set plan_json = to_jsonb(plan_json::text) where jsonb_typeof(plan_json) = 'object'`;

for (const [form, store] of [["a JSON object", asObject], ["a JSON string scalar", asString]] as const) {
  test(`next-up is read from the history when the plan is stored as ${form}`, options, () => withProfiles("2026-12-14", async (sql) => {
    await publishProgram(OTHER_USER_ID, queuePlanInput, { sql });
    assert.equal(await complete(sql, OTHER_USER_ID, "2026-12-14"), "push");
    assert.equal(await complete(sql, OTHER_USER_ID, "2026-12-15"), "pull");
    await store(sql);
    const kinds = (await sql`select distinct jsonb_typeof(plan_json) as kind from programs where user_id=${OTHER_USER_ID}::uuid`).map((row) => row.kind);
    assert.deepEqual(kinds, [form === "a JSON object" ? "object" : "string"]);

    process.env.TRAINING_LOG_TEST_TODAY = "2026-12-16";
    const today = await getToday(OTHER_USER_ID, "2026-12-16", { sql });
    assert.equal(today.mainBlock?.blockKey, "legs");
    assert.deepEqual(today.weekSchedule.days.find((day) => day.date === "2026-12-16")?.queue?.blocks.map((block) => block.key), ["legs"]);
    assert.deepEqual((await getWeekSchedule(OTHER_USER_ID, "2026-12-13", { sql })).days.find((day) => day.date === "2026-12-16")?.queue?.blocks.map((block) => block.key), ["legs"]);
    const pull = (await getToday(OTHER_USER_ID, "2026-12-15", { sql })).completedBlocks[0];
    assert.equal((await getBlock(OTHER_USER_ID, pull.id, { sql })).block.name, "Pull");
    assert.equal(await complete(sql, OTHER_USER_ID, "2026-12-16"), "legs");
    process.env.TRAINING_LOG_TEST_TODAY = "2026-12-17";
    assert.equal((await getToday(OTHER_USER_ID, "2026-12-17", { sql })).mainBlock?.blockKey, "push");
  }));
}
