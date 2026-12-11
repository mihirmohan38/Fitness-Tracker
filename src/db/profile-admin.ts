/** Operator-side profile management. Run from a trusted terminal with DIRECT_URL; never from a request. */
import { randomUUID } from "node:crypto";

import type { Sql } from "postgres";
import { z } from "zod";

import { FIRST_PROFILE_ID } from "@/lib/server/runtime-mode";

import { publishProductionProgram } from "./production-seed";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
const PLACEHOLDER_OWNER_EMAIL = "owner@placeholder.invalid";

export function parseEmail(value: unknown): string {
  const parsed = emailSchema.safeParse(value);
  if (!parsed.success) throw new Error("Provide a valid email address.");
  return parsed.data;
}

export interface InviteResult {
  profileId: string;
  created: boolean;
}

/**
 * Creates the invitation (a profile row) and gives a profile that has no
 * program yet the current published one. Safe to repeat: an existing
 * invitation is kept, and a profile that already has a program is not touched.
 */
export async function inviteProfile(sql: Sql, rawEmail: string, displayName: string | null = null): Promise<InviteResult> {
  const email = parseEmail(rawEmail);
  const [existing] = await sql<Array<{ id: string }>>`select id from profiles where email=${email}`;
  const profileId = existing?.id ?? randomUUID();
  if (!existing) {
    await sql`insert into profiles (id,email,display_name) values (${profileId}::uuid,${email},${displayName})`;
  }
  const [programs] = await sql<Array<{ count: number }>>`select count(*)::int as count from programs where user_id=${profileId}::uuid`;
  if (!programs || programs.count === 0) await publishProductionProgram(sql, profileId);
  return { profileId, created: !existing };
}

/** True until `claimOwnerProfile` has run: pre-existing data still has no real owner. */
export async function ownerIsUnclaimed(sql: Sql): Promise<boolean> {
  const [row] = await sql<Array<{ unclaimed: boolean }>>`
    select exists(select 1 from profiles where id=${FIRST_PROFILE_ID}::uuid and email=${PLACEHOLDER_OWNER_EMAIL}) as unclaimed
  `;
  return Boolean(row?.unclaimed);
}

/**
 * Gives the first-owner profile (which holds all pre-existing data) its real
 * email. Allowed once: after it is claimed, or after the owner has signed in,
 * the address can no longer be changed by this command.
 */
export async function claimOwnerProfile(sql: Sql, rawEmail: string): Promise<void> {
  const email = parseEmail(rawEmail);
  const updated = await sql<Array<{ id: string }>>`
    update profiles set email=${email}
    where id=${FIRST_PROFILE_ID}::uuid and email=${PLACEHOLDER_OWNER_EMAIL} and auth_user_id is null
      and not exists (select 1 from profiles other where other.email=${email})
    returning id
  `;
  if (updated.length !== 1) {
    throw new Error("The owner profile was already claimed, or that email already belongs to another profile.");
  }
}
