/**
 * Saves a plan for a profile and makes it active.
 *
 *   pnpm profile:publish-plan person@example.com path/to/plan.json
 *   pnpm profile:publish-plan person@example.com --block-1
 *
 * `--block-1` saves the built-in Block 1 program. Requires DIRECT_URL.
 */
import { readFileSync } from "node:fs";

import postgres from "postgres";

import { blockOnePlan } from "@/data/block-1";
import { parseEmail, savePlanForProfile } from "@/db/profile-admin";
import { publishProductionProgram } from "@/db/production-seed";

async function main(): Promise<void> {
  const email = parseEmail(process.argv[2]);
  const source = process.argv[3];
  if (!source) throw new Error("Provide a plan file path, or --block-1.");
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to save a plan.");

  const sql = postgres(connectionString, { max: 1, prepare: false });
  try {
    if (source === "--block-1") {
      // Block 1 predates plan-level rules, so it is stored as it always has been rather than through the validator.
      const [profile] = await sql<Array<{ id: string }>>`select id from profiles where email=${email}`;
      if (!profile) throw new Error("No profile has that email address. Invite them first.");
      await publishProductionProgram(sql, profile.id);
      process.stdout.write(`Saved ${blockOnePlan.name} (${blockOnePlan.version}) for ${email}.\n`);
      return;
    }
    let plan: unknown;
    try {
      plan = JSON.parse(readFileSync(source, "utf8"));
    } catch (error) {
      throw new Error(`Could not read ${source} as JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    const saved = await savePlanForProfile(sql, email, plan);
    process.stdout.write(`Saved ${saved.name} (${saved.version}) for ${email}.\n`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  const issues = (error as { issues?: unknown }).issues;
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  if (Array.isArray(issues)) for (const issue of issues) process.stderr.write(`  - ${String(issue)}\n`);
  process.exitCode = 1;
});
