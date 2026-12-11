/** Profile lookup and invitation linking for hosted deployments. */
import type { ProductionRootSql } from "./production-database";
import { hostedDatabase } from "./production-data";

export { FIRST_PROFILE_ID } from "./runtime-mode";

export interface Profile {
  id: string;
  email: string;
  displayName: string | null;
}

interface ProfileRow {
  id: string;
  email: string;
  display_name: string | null;
}

const toProfile = (row: ProfileRow): Profile => ({ id: row.id, email: row.email, displayName: row.display_name });

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Read-only: safe to call from GET handlers. */
export async function findProfileByAuthUser(authUserId: string, sql: ProductionRootSql = hostedDatabase()): Promise<Profile | null> {
  const [row] = await sql<ProfileRow[]>`select id,email,display_name from profiles where auth_user_id=${authUserId}::uuid`;
  return row ? toProfile(row) : null;
}

/** Read-only. Decides whether a sign-in email may be sent to this address. */
export async function isInvitedEmail(email: string, sql: ProductionRootSql = hostedDatabase()): Promise<boolean> {
  const [row] = await sql<Array<{ invited: boolean }>>`select exists(select 1 from profiles where email=${normalizeEmail(email)}) as invited`;
  return Boolean(row?.invited);
}

/**
 * Binds a verified sign-in to its invitation. Returns null when the email was
 * never invited, or when the invitation is already bound to a different
 * identity. Call only from the sign-in callback, never from a read path.
 */
export async function linkInvitedProfile(
  identity: { authUserId: string; email: string },
  sql: ProductionRootSql = hostedDatabase(),
): Promise<Profile | null> {
  const [row] = await sql<ProfileRow[]>`
    update profiles set auth_user_id=${identity.authUserId}::uuid
    where email=${normalizeEmail(identity.email)}
      and (auth_user_id is null or auth_user_id=${identity.authUserId}::uuid)
    returning id,email,display_name
  `;
  return row ? toProfile(row) : null;
}
