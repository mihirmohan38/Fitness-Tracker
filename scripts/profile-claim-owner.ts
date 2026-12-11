/**
 * Sets the real email on the first-owner profile, which holds all data that
 * existed before profiles. Run once after the multi-user migration.
 *
 *   pnpm profile:claim-owner owner@example.com
 */
import postgres from "postgres";

import { claimOwnerProfile, parseEmail } from "@/db/profile-admin";

async function main(): Promise<void> {
  const email = parseEmail(process.argv[2]);
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to claim the owner profile.");
  const sql = postgres(connectionString, { max: 1, prepare: false });
  try {
    await claimOwnerProfile(sql, email);
    process.stdout.write(`Owner profile now belongs to ${email}. Create their sign-in identity with: pnpm profile:invite ${email}\n`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
