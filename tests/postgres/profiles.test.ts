import assert from "node:assert/strict";
import test from "node:test";

import type { Sql } from "postgres";

import { claimOwnerProfile, inviteProfile, ownerIsUnclaimed, savePlanForProfile } from "@/db/profile-admin";
import { getToday } from "@/lib/server/production-data";
import type { ProductionRootSql } from "@/lib/server/production-database";
import { findProfileByAuthUser, linkInvitedProfile } from "@/lib/server/profiles";

import { customPlanInput } from "../fixtures/custom-plan";
import { TEST_USER_ID, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

const AUTH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const AUTH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const root = (sql: Sql) => sql as unknown as ProductionRootSql;

test("an invitation creates a usable profile once and is safe to repeat", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const first = await inviteProfile(sql, "  New.Person@Example.TEST ", "New Person");
    assert.equal(first.created, true);
    const again = await inviteProfile(sql, "new.person@example.test");
    assert.deepEqual(again, { profileId: first.profileId, created: false });

    const [row] = await sql`select email,display_name,auth_user_id from profiles where id=${first.profileId}::uuid`;
    assert.deepEqual({ ...row }, { email: "new.person@example.test", display_name: "New Person", auth_user_id: null });
    // A new profile has no plan until one is saved for it.
    assert.deepEqual([...await sql`select id from programs where user_id=${first.profileId}::uuid`], []);
    await assert.rejects(getToday(first.profileId, "2026-12-14", { sql }), (error) => (error as { code?: string }).code === "NO_PROGRAM");

    assert.deepEqual(await savePlanForProfile(sql, "New.Person@example.test", customPlanInput), { name: "Push Pull Legs", version: "v1" });
    assert.equal((await getToday(first.profileId, "2026-12-14", { sql })).mainBlock?.blockKey, "push");
    await assert.rejects(savePlanForProfile(sql, "nobody@example.test", customPlanInput), /Invite them first/);
    await assert.rejects(savePlanForProfile(sql, "new.person@example.test", { ...customPlanInput, startsOn: "2026-12-14" }), /startsOn must be a Sunday/);

    await assert.rejects(inviteProfile(sql, "not-an-email"), /valid email/);
  });
});

test("sign-in links only an invited email, only once, and uninvited identities resolve to nothing", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    const { profileId } = await inviteProfile(sql, "invited@example.test");

    assert.equal(await findProfileByAuthUser(AUTH_A, root(sql)), null);
    assert.equal(await linkInvitedProfile({ authUserId: AUTH_B, email: "stranger@example.test" }, root(sql)), null);
    assert.equal(await findProfileByAuthUser(AUTH_B, root(sql)), null);

    const linked = await linkInvitedProfile({ authUserId: AUTH_A, email: "Invited@Example.test" }, root(sql));
    assert.equal(linked?.id, profileId);
    assert.equal((await findProfileByAuthUser(AUTH_A, root(sql)))?.id, profileId);
    // Signing in again with the same identity is a no-op success.
    assert.equal((await linkInvitedProfile({ authUserId: AUTH_A, email: "invited@example.test" }, root(sql)))?.id, profileId);
    // A different identity presenting the same email cannot take the profile over.
    assert.equal(await linkInvitedProfile({ authUserId: AUTH_B, email: "invited@example.test" }, root(sql)), null);
    assert.equal((await findProfileByAuthUser(AUTH_A, root(sql)))?.id, profileId);

  });
});

test("the owner profile is claimed once and keeps the data that predates profiles", {
  skip: !hasPostgresTestDatabase(),
}, async () => {
  await withIsolatedPostgres(async ({ sql }) => {
    await inviteProfile(sql, "taken@example.test");
    await assert.rejects(claimOwnerProfile(sql, "taken@example.test"), /already/);
    assert.equal(await ownerIsUnclaimed(sql), true);
    await claimOwnerProfile(sql, "Owner@Example.test");
    assert.equal(await ownerIsUnclaimed(sql), false);
    await assert.rejects(claimOwnerProfile(sql, "someone-else@example.test"), /already claimed/);

    const [owner] = await sql`select email from profiles where id=${TEST_USER_ID}::uuid`;
    assert.equal(owner.email, "owner@example.test");
    const linked = await linkInvitedProfile({ authUserId: AUTH_A, email: "owner@example.test" }, root(sql));
    assert.equal(linked?.id, TEST_USER_ID);
    // The v7 publication ran before profiles existed; its program now belongs to the owner.
    assert.ok((await getToday(TEST_USER_ID, "2026-10-25", { sql })).mainBlock);
  }, { includeProgramPublications: true });
});
