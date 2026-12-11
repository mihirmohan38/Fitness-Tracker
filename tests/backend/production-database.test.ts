import assert from "node:assert/strict";
import test from "node:test";

import type { Pool, PoolConfig, QueryConfig } from "pg";

import {
  createProductionDatabase,
  createProductionSql,
  productionPoolConfig,
} from "@/lib/server/production-database";

type RecordedQuery = string | QueryConfig;

test("production pool is bounded and times out before a request can hang", () => {
  const config = productionPoolConfig("postgresql://database.example/app");

  assert.equal(config.connectionString, "postgresql://database.example/app");
  assert.equal(config.max, 2);
  assert.equal(config.idleTimeoutMillis, 5_000);
  assert.equal(config.connectionTimeoutMillis, 5_000);
  assert.equal(config.query_timeout, 15_000);
});

test("production pool keeps calendar dates as text so they cannot shift across time zones", () => {
  const config = productionPoolConfig("postgresql://database.example/app");
  const parseDate = config.types!.getTypeParser(1082, "text") as (value: string) => unknown;
  assert.equal(parseDate("2026-12-11"), "2026-12-11");
  const parseInteger = config.types!.getTypeParser(23, "text") as (value: string) => unknown;
  assert.equal(parseInteger("42"), 42);
});

test("production pool is registered with Fluid Compute exactly once", () => {
  const fakePool = {
    on() { return fakePool; },
  } as unknown as Pool;
  const attached: Pool[] = [];
  let config: PoolConfig | undefined;

  const database = createProductionDatabase("postgresql://database.example/app", {
    createPool(value) {
      config = value;
      return fakePool;
    },
    attachPool(pool) {
      attached.push(pool);
    },
  });

  assert.equal(database.pool, fakePool);
  assert.equal(attached.length, 1);
  assert.equal(attached[0], fakePool);
  assert.equal(config?.idleTimeoutMillis, 5_000);
});

test("official Fluid lifecycle helper recognizes the pg pool", async () => {
  const { pool } = createProductionDatabase("postgresql://database.example/app");
  try {
    assert.ok(pool.listenerCount("release") >= 1);
  } finally {
    await pool.end();
  }
});

test("tagged queries remain parameterized when executed through pg", async () => {
  const queries: RecordedQuery[] = [];
  const pool = {
    async query(query: RecordedQuery) {
      queries.push(query);
      return { rows: [{ value: "ok" }] };
    },
  } as unknown as Pool;

  const sql = createProductionSql(pool);
  const malicious = "value'); drop table sets; --";
  const rows = await sql<{ value: string }[]>`select ${malicious}::text as value`;

  assert.deepEqual(rows, [{ value: "ok" }]);
  assert.deepEqual(queries, [{ text: "select $1::text as value", values: [malicious] }]);
});

test("transactions use one checked-out client and always release it", async () => {
  const queries: RecordedQuery[] = [];
  const releases: Array<boolean | Error | undefined> = [];
  const client = {
    async query(query: RecordedQuery) {
      queries.push(query);
      return typeof query === "string" ? { rows: [] } : { rows: [{ id: 7 }] };
    },
    release(error?: boolean | Error) {
      releases.push(error);
    },
  };
  const pool = {
    async query() {
      throw new Error("transaction queries must not use pool.query");
    },
    async connect() {
      return client;
    },
  } as unknown as Pool;

  const sql = createProductionSql(pool);
  const id = await sql.begin(async (transaction) => {
    const [row] = await transaction<{ id: number }[]>`select ${7}::int as id`;
    return row.id;
  });

  assert.equal(id, 7);
  assert.deepEqual(queries, [
    "begin",
    { text: "select $1::int as id", values: [7] },
    "commit",
  ]);
  assert.deepEqual(releases, [false]);
});

test("failed and ambiguous transactions are rolled back, destroyed, and never retried", async () => {
  const queries: RecordedQuery[] = [];
  const releases: Array<boolean | Error | undefined> = [];
  const client = {
    async query(query: RecordedQuery) {
      queries.push(query);
      if (query === "commit") throw new Error("connection lost during commit");
      return typeof query === "string" ? { rows: [] } : { rows: [{ id: 9 }] };
    },
    release(error?: boolean | Error) {
      releases.push(error);
    },
  };
  let checkouts = 0;
  const pool = {
    async query() {
      throw new Error("transaction queries must not use pool.query");
    },
    async connect() {
      checkouts += 1;
      return client;
    },
  } as unknown as Pool;

  const sql = createProductionSql(pool);
  await assert.rejects(
    sql.begin(async (transaction) => {
      await transaction`select ${9}::int as id`;
    }),
    /connection lost during commit/,
  );

  assert.equal(checkouts, 1);
  assert.deepEqual(queries, [
    "begin",
    { text: "select $1::int as id", values: [9] },
    "commit",
    "rollback",
  ]);
  assert.deepEqual(releases, [true]);
});
