/**
 * Invites one person: creates their profile and their Supabase sign-in
 * identity. The profile starts with no plan (see profile:publish-plan). They can then sign in with that email address
 * (magic link or Google).
 *
 *   pnpm profile:invite person@example.com ["Display Name"]
 *
 * Requires DIRECT_URL, SUPABASE_URL and SUPABASE_SECRET_KEY.
 */
import { randomBytes } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";

import { inviteProfile, ownerIsUnclaimed, parseEmail } from "@/db/profile-admin";

function adminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required to create the sign-in identity.");
  return createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function findAuthUserId(admin: SupabaseClient, email: string): Promise<string | null> {
  for (let page = 1; page <= 50; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(`Supabase could not list identities (${error.code ?? error.status}).`);
    const match = data.users.find((user) => user.email?.toLowerCase() === email);
    if (match) return match.id;
    if (data.users.length < 200) return null;
  }
  return null;
}

/**
 * Ensures a confirmed identity exists with a password nobody knows. An identity
 * that already exists may have been self-registered with a chosen password
 * before sign-ups were turned off, so its password is replaced.
 */
async function ensureAuthUser(admin: SupabaseClient, email: string): Promise<"created" | "secured existing"> {
  const password = randomBytes(48).toString("base64url");
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (!error) return "created";
  if (error.code !== "email_exists" && error.status !== 422) {
    throw new Error(`Supabase could not create the sign-in identity (${error.code ?? error.status}).`);
  }
  const existingId = await findAuthUserId(admin, email);
  if (!existingId) throw new Error("Supabase reports the identity exists but it could not be found.");
  const { error: updateError } = await admin.auth.admin.updateUserById(existingId, { password, email_confirm: true });
  if (updateError) throw new Error(`Supabase could not secure the existing identity (${updateError.code ?? updateError.status}).`);
  return "secured existing";
}

async function main(): Promise<void> {
  const email = parseEmail(process.argv[2]);
  const displayName = process.argv[3]?.trim() || null;
  const connectionString = process.env.DIRECT_URL;
  if (!connectionString) throw new Error("DIRECT_URL is required to invite a profile.");
  const admin = adminClient();

  const sql = postgres(connectionString, { max: 1, prepare: false });
  try {
    if (await ownerIsUnclaimed(sql)) {
      process.stdout.write("Note: the owner profile is unclaimed. If this database held data before profiles existed, run `pnpm profile:claim-owner <email>` for its owner BEFORE inviting that same email, or the data will stay on the unclaimed profile.\n");
    }
    const identity = await ensureAuthUser(admin, email);
    const result = await inviteProfile(sql, email, displayName);
    process.stdout.write(`${result.created ? "Invited" : "Already invited"}: ${email} (profile ${result.profileId}; sign-in identity ${identity}).\n`);
  } finally {
    await sql.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
