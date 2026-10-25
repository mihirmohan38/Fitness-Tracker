import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import postgres, { type Sql } from "postgres";

const databasePrefix = "training_log_test_";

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

async function applyMigrations(sql: Sql, includeProgramPublications: boolean): Promise<void> {
  const directory = path.join(process.cwd(), "supabase", "migrations");
  const filenames = (await readdir(directory))
    .filter((filename) => filename.endsWith(".sql"))
    .filter((filename) => includeProgramPublications || !filename.includes("_publish_"))
    .sort();

  if (filenames.length === 0) {
    throw new Error("No checked-in Supabase migrations were found.");
  }

  for (const filename of filenames) {
    const migration = await readFile(path.join(directory, filename), "utf8");
    await sql.unsafe(migration);
  }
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
  options: { includeProgramPublications?: boolean } = {},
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
    await applyMigrations(sql, options.includeProgramPublications ?? false);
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
