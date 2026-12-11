import { attachDatabasePool } from "@vercel/functions";
import { Pool, types, type PoolClient, type PoolConfig, type QueryResultRow } from "pg";

type QueryValue = unknown;
type QueryRows = readonly (object | undefined)[];

export type ProductionQuerySql = {
  <T extends QueryRows = QueryResultRow[]>(
    template: TemplateStringsArray,
    ...parameters: readonly QueryValue[]
  ): Promise<T>;
  array: (values: readonly QueryValue[]) => readonly QueryValue[];
};

export type ProductionRootSql = ProductionQuerySql & {
  begin: <T>(run: (sql: ProductionQuerySql) => Promise<T>) => Promise<T>;
};

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;
type AttachablePool = Pick<Pool, "connect" | "on" | "query">;

const DATE_OID = 1082;
/**
 * Calendar dates stay as their `YYYY-MM-DD` text. The driver's default turns a
 * DATE into a JavaScript Date at local midnight, which shifts the day whenever
 * the server's time zone is ahead of UTC.
 */
const calendarDateTypes: NonNullable<PoolConfig["types"]> = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === DATE_OID && format !== "binary"
      ? (value: string) => value
      : types.getTypeParser(oid, format as "text")) as NonNullable<PoolConfig["types"]>["getTypeParser"],
};

export const productionPoolConfig = (connectionString: string): PoolConfig => ({
  connectionString,
  // Fluid Compute can run concurrent requests in one instance. Two clients
  // avoid a one-connection bottleneck while keeping the Supabase-side pool
  // deliberately small for this single-user application.
  max: 2,
  idleTimeoutMillis: 5_000,
  connectionTimeoutMillis: 5_000,
  query_timeout: 15_000,
  application_name: "training-log-vercel",
  types: calendarDateTypes,
});

function statement(
  template: TemplateStringsArray,
  parameters: readonly QueryValue[],
): { text: string; values: QueryValue[] } {
  let text = template[0] ?? "";
  for (let index = 0; index < parameters.length; index += 1) {
    text += `$${index + 1}${template[index + 1] ?? ""}`;
  }
  return { text, values: [...parameters] };
}

function queryTag(queryable: Queryable): ProductionQuerySql {
  const sql = async <T extends QueryRows = QueryResultRow[]>(
    template: TemplateStringsArray,
    ...parameters: readonly QueryValue[]
  ): Promise<T> => {
    const result = await queryable.query(statement(template, parameters));
    return result.rows as unknown as T;
  };
  sql.array = (values: readonly QueryValue[]) => values;
  return sql;
}

export function createProductionSql(pool: AttachablePool): ProductionRootSql {
  const sql = queryTag(pool);
  const root = sql as ProductionRootSql;

  root.begin = async <T>(run: (transaction: ProductionQuerySql) => Promise<T>): Promise<T> => {
    const client = await pool.connect();
    let destroyClient = false;
    try {
      await client.query("begin");
      const result = await run(queryTag(client));
      await client.query("commit");
      return result;
    } catch (error) {
      destroyClient = true;
      try {
        await client.query("rollback");
      } catch {
        // Preserve the original error. The client is destroyed below, so a
        // failed rollback cannot leak an uncertain transaction into the pool.
      }
      throw error;
    } finally {
      client.release(destroyClient);
    }
  };

  return root;
}

export function createProductionDatabase(
  connectionString: string,
  dependencies: {
    createPool?: (config: PoolConfig) => Pool;
    attachPool?: (pool: Pool) => void;
  } = {},
): { pool: Pool; sql: ProductionRootSql } {
  const pool = (dependencies.createPool ?? ((config) => new Pool(config)))(
    productionPoolConfig(connectionString),
  );
  pool.on("error", (error) => {
    console.error("Unexpected idle PostgreSQL client error.", error);
  });
  (dependencies.attachPool ?? attachDatabasePool)(pool);
  return { pool, sql: createProductionSql(pool) };
}
