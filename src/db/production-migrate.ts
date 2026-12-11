/**
 * Applies the checked-in Supabase schema using a direct Postgres connection.
 * Never run this in a Vercel request: use it from CI or a developer machine.
 */
import fs from "node:fs";
import path from "node:path";

import postgres from "postgres";

/**
 * Applies migrations that have not run yet and records each one in
 * `supabase_migrations.schema_migrations`, the same ledger `supabase db push`
 * uses, so the two tools can be used on one database without reapplying files.
 */
export async function migrateProduction(): Promise<string[]> {
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to apply Supabase migrations.");
  const sql = postgres(connectionString, { max: 1, prepare: false, onnotice: () => undefined });
  const applied: string[] = [];
  try {
    await sql.unsafe(`
      create schema if not exists supabase_migrations;
      create table if not exists supabase_migrations.schema_migrations (
        version text primary key,
        statements text[],
        name text
      );
    `);
    const recorded = new Set((await sql<Array<{ version: string }>>`select version from supabase_migrations.schema_migrations`).map((row) => row.version));
    const directory = path.join(process.cwd(), "supabase", "migrations");
    const filenames = fs.readdirSync(directory)
      .filter((filename) => filename.endsWith(".sql"))
      .sort();
    for (const filename of filenames) {
      const match = /^(\d+)_(.+)\.sql$/.exec(filename);
      if (!match) throw new Error(`Migration filename is not <version>_<name>.sql: ${filename}`);
      const [, version, name] = match;
      if (recorded.has(version)) continue;
      const statement = fs.readFileSync(path.join(directory, filename), "utf8");
      await sql.unsafe(statement);
      await sql`insert into supabase_migrations.schema_migrations (version,statements,name) values (${version},${[statement]},${name})`;
      applied.push(filename);
    }
  } finally {
    await sql.end();
  }
  return applied;
}

if (process.argv[1]?.endsWith("production-migrate.ts")) {
  migrateProduction().then((applied) => console.log(applied.length ? `Applied ${applied.length} migration(s): ${applied.join(", ")}` : "No pending migrations.")).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
