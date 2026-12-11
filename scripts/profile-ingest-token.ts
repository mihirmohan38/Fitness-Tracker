/**
 * Creates the ingest token a person's iPhone Shortcuts automation uses to send
 * their daily steps, replacing any token they had. Prints the token once.
 *
 *   pnpm profile:ingest-token person@example.com
 *
 * Requires DIRECT_URL. See docs/DAILY-NUMBERS.md.
 */
import postgres from "postgres";

import { parseEmail } from "@/db/profile-admin";
import { createIngestToken } from "@/lib/server/daily-numbers/postgres";
import type { ProductionRootSql } from "@/lib/server/production-database";

async function main(): Promise<void> {
  const email = parseEmail(process.argv[2]);
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to create an ingest token.");
  const sql = postgres(connectionString, { max: 1, prepare: false });
  try {
    const [profile] = await sql<Array<{ id: string }>>`select id from profiles where email=${email}`;
    if (!profile) throw new Error("No profile has that email address. Invite them first.");
    const token = await createIngestToken(profile.id, { sql: sql as unknown as ProductionRootSql });
    process.stdout.write(`Ingest token for ${email} (any previous token for this person no longer works):\n\n${token}\n\n`);
    process.stdout.write("Copy it into the Shortcut now. It is stored only as a hash and cannot be shown again.\n");
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
