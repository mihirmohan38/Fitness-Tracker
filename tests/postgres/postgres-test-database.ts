import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import postgres, { type Sql } from "postgres";

const databasePrefix = "training_log_test_";

/** The first-owner profile created by the multi-user migration; owns fixture rows by default. */
export const TEST_USER_ID = "00000000-0000-4000-8000-000000000001";
export const OTHER_USER_ID = "00000000-0000-4000-8000-000000000002";

function quotedIdentifier(value: string): string {
  if (!/^[a-z0-9_]+$/.test(value)) {
    throw new Error(`Unsafe PostgreSQL identifier: ${value}`);
  }
  return `"${value}"`;
}

function configuredBaseUrl(): URL {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) {
    throw new Error("TEST_DATABASE_URL is required for PostgreSQL integration tests.");
  }

  const url = new URL(value);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error("TEST_DATABASE_URL must use the postgres or postgresql protocol.");
  }
  return url;
}

interface MigrationRange {
  includeProgramPublications: boolean;
  /** Apply only files whose timestamp prefix is below this value. */
  before?: string;
  /** Apply only files whose timestamp prefix is at or above this value. */
  from?: string;
}

async function applyMigrations(sql: Sql, range: MigrationRange): Promise<void> {
  const directory = path.join(process.cwd(), "supabase", "migrations");
  const filenames = (await readdir(directory))
    .filter((filename) => filename.endsWith(".sql"))
    .filter((filename) => range.includeProgramPublications || !filename.includes("_publish_"))
    .filter((filename) => !range.before || filename < range.before)
    .filter((filename) => !range.from || filename >= range.from)
    .sort();

  if (filenames.length === 0) {
    throw new Error("No checked-in Supabase migrations were found.");
  }

  for (const filename of filenames) {
    const migration = await readFile(path.join(directory, filename), "utf8");
    await sql.unsafe(migration);
  }
  await defaultFixtureOwner(sql);
}

// Fixtures insert rows with raw SQL and no owner. Defaulting the owner here,
// in the test database only, keeps them valid; production has no default, so
// application code must always name the profile.
async function defaultFixtureOwner(sql: Sql): Promise<void> {
  const tables = await sql<Array<{ table_name: string }>>`
    select table_name from information_schema.columns
    where table_schema='public' and column_name='user_id'
  `;
  for (const { table_name } of tables) {
    await sql.unsafe(`alter table public.${quotedIdentifier(table_name)} alter column user_id set default '${TEST_USER_ID}'`);
  }
}

/**
 * Applies the migrations a suite deferred with `migrationsBefore`, so a test can
 * place data or replay a historical migration at its real point in history.
 */
export async function applyMigrationsFrom(sql: Sql, from: string): Promise<void> {
  await applyMigrations(sql, { includeProgramPublications: false, from });
}

/** Creates a second profile, for isolation tests. */
export async function createProfile(sql: Sql, id: string, email: string): Promise<string> {
  await sql`insert into profiles (id,email) values (${id}::uuid,${email})`;
  return id;
}

export function hasPostgresTestDatabase(): boolean {
  return Boolean(process.env.TEST_DATABASE_URL);
}

/**
 * Creates a database for one suite, applies every checked-in Supabase migration,
 * and drops the database afterward. The configured database is only used as an
 * administration connection and is never reset or mutated.
 */
export async function withIsolatedPostgres<T>(
  run: (context: { connectionString: string; sql: Sql }) => Promise<T>,
  options: { includeProgramPublications?: boolean; migrationsBefore?: string } = {},
): Promise<T> {
  const baseUrl = configuredBaseUrl();
  const databaseName = `${databasePrefix}${process.pid}_${randomBytes(6).toString("hex")}`;
  const databaseIdentifier = quotedIdentifier(databaseName);
  const admin = postgres(baseUrl.toString(), {
    max: 1,
    prepare: false,
    connect_timeout: 10,
    onnotice: () => undefined,
  });

  let created = false;
  let sql: Sql | undefined;
  try {
    await admin.unsafe(`create database ${databaseIdentifier}`);
    created = true;

    const isolatedUrl = new URL(baseUrl);
    isolatedUrl.pathname = `/${databaseName}`;
    sql = postgres(isolatedUrl.toString(), {
      max: 1,
      prepare: false,
      connect_timeout: 10,
      onnotice: () => undefined,
    });
    await applyMigrations(sql, { includeProgramPublications: options.includeProgramPublications ?? false, before: options.migrationsBefore });
    return await run({ connectionString: isolatedUrl.toString(), sql });
  } finally {
    if (sql) await sql.end({ timeout: 5 });
    try {
      if (created) {
        await admin.unsafe(`drop database if exists ${databaseIdentifier} with (force)`);
      }
    } finally {
      await admin.end({ timeout: 5 });
    }
  }
}
