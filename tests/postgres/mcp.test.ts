import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";

import type { Sql } from "postgres";

import { publishProductionProgram } from "@/db/production-seed";
import { handleMcpRequest } from "@/lib/server/mcp/http";
import { createTrainingMcpHandler } from "@/lib/server/mcp/server";
import { supabaseJwtVerifier, verifyAccessToken, type AccessTokenDependencies } from "@/lib/server/mcp/token";
import type { McpRuntime } from "@/lib/server/mcp/tools";
import * as dailyNumbers from "@/lib/server/daily-numbers/postgres";
import * as productionData from "@/lib/server/production-data";
import type { ProductionRootSql } from "@/lib/server/production-database";
import { findProfileByAuthUser } from "@/lib/server/profiles";

import { customPlanInput } from "../fixtures/custom-plan";
import { OTHER_USER_ID, TEST_USER_ID, createProfile, hasPostgresTestDatabase, withIsolatedPostgres } from "./postgres-test-database";

/**
 * The hosted path end to end: a signed access token is verified against an
 * in-memory JWKS, mapped to a profile in PostgreSQL, and every tool reads and
 * writes through the hosted repository for that profile only.
 */

const ISSUER = "https://project.supabase.test/auth/v1";
const OWNER_AUTH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_AUTH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STRANGER_AUTH = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const KID = "postgres-mcp-key";

const base64url = (value: Uint8Array | string) => Buffer.from(value).toString("base64url");

async function tokenFactory() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = { ...(await webcrypto.subtle.exportKey("jwk", pair.publicKey)), kid: KID, alg: "ES256", use: "sig" };
  const sign = async (sub: string) => {
    const head = base64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: KID }));
    const now = Math.floor(Date.now() / 1000);
    const body = base64url(JSON.stringify({ iss: ISSUER, sub, aud: "authenticated", role: "authenticated", client_id: "test-client", iat: now, exp: now + 600 }));
    const signature = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, Buffer.from(`${head}.${body}`));
    return `${head}.${body}.${base64url(new Uint8Array(signature))}`;
  };
  const offlineFetch: typeof fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === `${ISSUER}/.well-known/jwks.json`) return Response.json({ keys: [jwk] });
    throw new Error(`unexpected network request: ${url}`);
  };
  return { sign, offlineFetch };
}

function runtimeFor(sql: Sql): McpRuntime {
  return {
    getToday: (userId, date) => productionData.getToday(userId, date, { sql }),
    getTodayDate: (userId) => productionData.getTodayDate(userId, { sql }),
    getWeekSchedule: (userId, weekStart) => productionData.getWeekSchedule(userId, weekStart, { sql }),
    getHistory: (userId, input) => productionData.getHistory(userId, input, { sql }),
    getWeeklyReport: (userId, from, to) => productionData.getWeeklyReport(userId, from, to, { sql }),
    getProgram: (userId) => productionData.getProgram(userId, { sql }),
    publishProgram: (userId, input) => productionData.publishProgram(userId, input, { sql }),
    getDailyNumbers: (userId, range) => dailyNumbers.getDailyNumbers(userId, range, { sql }),
    getFoodEntries: (userId, date) => dailyNumbers.getFoodEntries(userId, date, { sql }),
    addFoodEntry: (userId, input) => dailyNumbers.addFoodEntry(userId, input, { sql }),
    updateFoodEntry: (userId, id, input) => dailyNumbers.updateFoodEntry(userId, id, input, { sql }),
    deleteFoodEntry: (userId, id) => dailyNumbers.deleteFoodEntry(userId, id, { sql }),
    setSteps: (userId, input) => dailyNumbers.setSteps(userId, input, { sql }),
    setTargets: (userId, input) => dailyNumbers.setTargets(userId, input, { sql }),
  };
}

async function toolCall(send: (token: string, body: unknown) => Promise<Response>, token: string, name: string, args: Record<string, unknown> = {}) {
  const response = await send(token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  assert.equal(response.status, 200);
  const text = await response.text();
  const json = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("") || text;
  const result = JSON.parse(json).result as { isError?: boolean; content: Array<{ text: string }> };
  return { isError: result.isError === true, body: JSON.parse(result.content[0].text) };
}

test("each access token reads and saves only its own profile's plan", { skip: !hasPostgresTestDatabase() }, async () => {
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  try {
    await withIsolatedPostgres(async ({ sql }) => {
      await publishProductionProgram(sql, TEST_USER_ID);
      await createProfile(sql, OTHER_USER_ID, "other@example.test");
      await sql`update profiles set auth_user_id=${OWNER_AUTH}::uuid where id=${TEST_USER_ID}::uuid`;
      await sql`update profiles set auth_user_id=${OTHER_AUTH}::uuid where id=${OTHER_USER_ID}::uuid`;

      const { sign, offlineFetch } = await tokenFactory();
      const deps: AccessTokenDependencies = {
        issuer: ISSUER,
        verifyJwt: supabaseJwtVerifier({ url: "https://project.supabase.test", key: "sb_publishable_test", fetch: offlineFetch }),
        findProfile: (authUserId) => findProfileByAuthUser(authUserId, sql as unknown as ProductionRootSql),
        now: () => Math.floor(Date.now() / 1000),
      };
      const handler = createTrainingMcpHandler(runtimeFor(sql));
      const send = (token: string, body: unknown) => handleMcpRequest(new Request("http://localhost/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      }), { mode: () => "hosted", verifyToken: (token) => verifyAccessToken(token, deps), handler });

      const owner = await sign(OWNER_AUTH);
      const other = await sign(OTHER_AUTH);
      const ownerPlan = (await toolCall(send, owner, "get_program")).body.program.id as string;

      const empty = await toolCall(send, other, "get_program");
      assert.equal(empty.isError, true);
      assert.equal(empty.body.code, "NO_PROGRAM");

      const saved = await toolCall(send, other, "save_plan", { plan: customPlanInput });
      assert.equal(saved.isError, false, JSON.stringify(saved.body));
      assert.equal((await toolCall(send, other, "get_program")).body.program.id, customPlanInput.id);
      assert.equal((await toolCall(send, owner, "get_program")).body.program.id, ownerPlan);

      const rows = await sql<Array<{ user_id: string; id: string }>>`select user_id::text, id from programs where id=${customPlanInput.id}`;
      assert.deepEqual(rows.map((row) => row.user_id), [OTHER_USER_ID]);

      const week = await toolCall(send, other, "get_week_schedule", { weekStart: "2026-12-13" });
      assert.equal(week.isError, false, JSON.stringify(week.body));
      assert.equal(week.body.program.id, customPlanInput.id);

      // Daily numbers: each token logs and corrects only its own profile's food.
      const logged = await toolCall(send, other, "log_food", { date: "2026-12-13", label: "Toast", calories: 250, protein_g: 8, carbs_g: 40, fat_g: 6.5 });
      assert.equal(logged.isError, false, JSON.stringify(logged.body));
      const foodOwners = await sql<Array<{ user_id: string }>>`select user_id::text from food_entries`;
      assert.deepEqual(foodOwners.map((row) => row.user_id), [OTHER_USER_ID]);
      const ownersView = await toolCall(send, owner, "get_daily_numbers", { from: "2026-12-13", to: "2026-12-13" });
      assert.equal(ownersView.body.days[0].nutrition, null);
      const notTheirs = await toolCall(send, owner, "delete_food_entry", { id: logged.body.id });
      assert.equal(notTheirs.isError, true);
      assert.equal(notTheirs.body.code, "NOT_FOUND");
      assert.equal((await toolCall(send, other, "get_food_entries", { date: "2026-12-13" })).body.entries.length, 1);

      const stranger = await send(await sign(STRANGER_AUTH), { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      assert.equal(stranger.status, 401);
      assert.match(stranger.headers.get("www-authenticate") ?? "", /not been invited/);
    });
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
});
