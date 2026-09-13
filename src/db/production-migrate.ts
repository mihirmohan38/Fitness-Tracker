/**
 * Applies the checked-in Supabase schema using a direct Postgres connection.
 * Never run this in a Vercel request: use it from CI or a developer machine.
 */
import fs from "node:fs";
import path from "node:path";

import postgres from "postgres";

export async function migrateProduction(): Promise<void> {
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to apply Supabase migrations.");
  const sql = postgres(connectionString, { max: 1 });
  try {
    const directory = path.join(process.cwd(), "supabase", "migrations");
    const filenames = fs.readdirSync(directory)
      .filter((filename) => filename.endsWith(".sql"))
      .sort();
    for (const filename of filenames) {
      const migrationPath = path.join(directory, filename);
      await sql.unsafe(fs.readFileSync(migrationPath, "utf8"));
    }
  } finally {
    await sql.end();
  }
}

if (process.argv[1]?.endsWith("production-migrate.ts")) {
  migrateProduction().then(() => console.log("Applied Supabase production migration.")).catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
