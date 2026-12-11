import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { publishProductionProgram } from "@/db/production-seed";
import {
  getBlock,
  getExport,
  getHistory,
  getProgram,
  getToday,
  getWeeklyReport,
  getWeekSchedule,
  mutateBlock,
  writeActivity,
  writeSet,
} from "@/lib/server/production-data";

import {
  OTHER_USER_ID,
  TEST_USER_ID,
  createProfile,
  hasPostgresTestDatabase,
  withIsolatedPostgres,
} from "./postgres-test-database";

const DATE = "2026-09-07";

async function twoProfiles(sql: Sql): Promise<void> {
  await createProfile(sql, OTHER_USER_ID, "other@example.test");
  await publishProductionProgram(sql, TEST_USER_ID);
  await publishProductionProgram(sql, OTHER_USER_ID);
}

async function logBenchSet(sql: Sql, userId: string, loadValue: number) {
  const today = await getToday(userId, DATE, { sql });
  assert.ok(today.mainBlock);
  await mutateBlock(userId, today.mainBlock.id, { action: "start" }, { sql });
  const { set } = await writeSet(userId, {
    blockId: today.mainBlock.id,
    exerciseKey: "bench_press",
    setNumber: 1,
    loadMode: "external_weight",
    loadValue,
    loadUnit: "lb",
    reps: 5,
    completed: true,
  }, { sql });
  return { blockId: today.mainBlock.id, set };
}

test("two profiles train on the same date with the same ids and never see each other", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await twoProfiles(sql);

    const mine = await logBenchSet(sql, TEST_USER_ID, 140);

    const otherBefore = await getToday(OTHER_USER_ID, DATE, { sql });
    assert.equal(otherBefore.mainBlock?.id, mine.blockId, "block ids are per-profile, so they coincide");
    assert.equal(otherBefore.mainBlock?.status, "not_started");
    assert.deepEqual(otherBefore.mainBlock?.actual.sets, []);
    assert.deepEqual((await getHistory(OTHER_USER_ID, {}, { sql })).days, []);
    assert.deepEqual((await getExport(OTHER_USER_ID, { sql })).days, []);
    await assert.rejects(getBlock(OTHER_USER_ID, mine.blockId, { sql }), /not found/i);

    const theirs = await logBenchSet(sql, OTHER_USER_ID, 95);
    assert.notEqual(theirs.set.id, mine.set.id);

    const mineAfter = await getBlock(TEST_USER_ID, mine.blockId, { sql });
    assert.deepEqual(mineAfter.block.actual.sets.map((entry) => entry.loadValue), [140]);
    const theirsAfter = await getBlock(OTHER_USER_ID, theirs.blockId, { sql });
    assert.deepEqual(theirsAfter.block.actual.sets.map((entry) => entry.loadValue), [95]);

    for (const [userId, expected] of [[TEST_USER_ID, 140], [OTHER_USER_ID, 95]] as const) {
      const history = await getHistory(userId, {}, { sql });
      assert.deepEqual(history.days.map((day) => day.date), [DATE]);
      const report = await getWeeklyReport(userId, DATE, DATE, { sql });
      const loads = report.sessions.flatMap((session) => session.blocks.flatMap((block) => block.actual.sets.map((entry) => entry.loadValue)));
      assert.deepEqual(loads, [expected]);
      const exported = await getExport(userId, { sql });
      assert.equal(exported.programs.length, 1);
      assert.deepEqual(exported.days.flatMap((day) => day.blocks.flatMap((block) => block.sets.map((entry) => entry.loadValue))), [expected]);
      assert.ok(exported.days.every((day) => (day as { user_id?: string }).user_id === userId));
    }
  });
});

test("previous performance and exercise memory come only from the same profile", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await twoProfiles(sql);
    const mine = await logBenchSet(sql, TEST_USER_ID, 140);
    await mutateBlock(TEST_USER_ID, mine.blockId, { action: "complete" }, { sql });

    const nextWeek = await getToday(OTHER_USER_ID, "2026-09-14", { sql });
    assert.equal(nextWeek.mainBlock?.previousPerformance, null);
    const otherNext = await getToday(OTHER_USER_ID, "2026-09-14", { sql });
    await mutateBlock(OTHER_USER_ID, otherNext.mainBlock!.id, { action: "start" }, { sql });
    const otherBlock = await getBlock(OTHER_USER_ID, otherNext.mainBlock!.id, { sql });
    assert.equal(otherBlock.block.previousPerformance, null);
    assert.equal(JSON.stringify(otherBlock.block.exerciseMemory ?? {}).includes("140"), false);

    const mineNext = await getToday(TEST_USER_ID, "2026-09-14", { sql });
    assert.equal(mineNext.mainBlock?.previousPerformance?.date, DATE, "the owner still sees their own history");
  });
});

test("writes aimed at another profile's rows are rejected and change nothing", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await twoProfiles(sql);
    const mine = await logBenchSet(sql, TEST_USER_ID, 140);
    const today = await getToday(TEST_USER_ID, DATE, { sql });
    const flexibility = [...today.laterBlocks, ...today.optionalBlocks].find((block) => block.prescription.activities.some((activity) => activity.type !== "exercise" && activity.type !== "skill"));
    assert.ok(flexibility, "fixture day needs a non-exercise activity");
    const activityKey = flexibility.prescription.activities.find((activity) => activity.type !== "exercise" && activity.type !== "skill")!.key;
    const { activity } = await writeActivity(TEST_USER_ID, { blockId: flexibility.id, activityKey, status: "complete" }, { sql });

    const snapshot = async () => JSON.stringify(await sql`
      select (select jsonb_agg(to_jsonb(s) order by s.id) from sets s where s.user_id=${TEST_USER_ID}::uuid) as sets,
             (select jsonb_agg(to_jsonb(a) order by a.id) from activities a where a.user_id=${TEST_USER_ID}::uuid) as activities,
             (select jsonb_agg(to_jsonb(b) order by b.id) from blocks b where b.user_id=${TEST_USER_ID}::uuid) as blocks
    `);
    const before = await snapshot();

    await assert.rejects(writeSet(OTHER_USER_ID, { id: mine.set.id, loadValue: 999 }, { sql }), /Set not found/);
    await assert.rejects(
      writeActivity(OTHER_USER_ID, { id: activity.id, blockId: flexibility.id, activityKey, status: "skipped" }, { sql }),
      /Activity not found/,
    );
    // The same block id resolves to the caller's own block, never the other profile's.
    await mutateBlock(OTHER_USER_ID, mine.blockId, { action: "skip" }, { sql });

    assert.equal(await snapshot(), before);
    assert.equal((await getBlock(TEST_USER_ID, mine.blockId, { sql })).block.status, "in_progress");
  });
});

test("a profile without a program gets a clear error and the repository refuses a missing profile id", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await createProfile(sql, OTHER_USER_ID, "other@example.test");
    await publishProductionProgram(sql, TEST_USER_ID);

    await assert.rejects(getToday(OTHER_USER_ID, DATE, { sql }), /No active training program/);
    await assert.rejects(getProgram(OTHER_USER_ID, { sql }), /No active training program/);
    await assert.rejects(getWeekSchedule(OTHER_USER_ID, "2026-09-06", { sql }), /No active training program/);
    assert.equal((await getProgram(TEST_USER_ID, { sql })).program.id.length > 0, true);

    for (const bad of ["", "not-a-uuid", undefined as unknown as string]) {
      await assert.rejects(getToday(bad, DATE, { sql }), /profile id is required/);
    }
  });
});
