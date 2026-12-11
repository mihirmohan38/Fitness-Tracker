import assert from "node:assert/strict";
import test from "node:test";

import { blockOnePlan } from "@/data/block-1";
import { getTodayWithSql } from "@/lib/server/production-data";
import { createProductionDatabase } from "@/lib/server/production-database";

import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

test("pg adapter preserves repository query and transaction behavior", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ connectionString }) => {
    const { pool, sql } = createProductionDatabase(connectionString);
    try {
      await sql`
        insert into programs (id,name,version,starts_on,plan_json,active)
        values (
          ${blockOnePlan.id},${blockOnePlan.name},${blockOnePlan.version},
          ${blockOnePlan.startsOn},${JSON.stringify(blockOnePlan)}::jsonb,true
        )
      `;
      const today = await getTodayWithSql(TEST_USER_ID, "2026-09-07", sql);

      assert.equal(today.date, "2026-09-07");
      assert.equal(today.mainBlock?.blockKey, "upper_a");
      assert.equal(today.weekSchedule.days.length, 7);

      const preparedStatements = await sql<{ name: string }[]>`
        select name from pg_prepared_statements
      `;
      assert.equal(preparedStatements.length, 0);
    } finally {
      await pool.end();
    }
  });
});
