import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { apiError } from "@/lib/server/api";
import { NotInvitedError, UnauthenticatedError, requireUser, type RequireUserDependencies } from "@/lib/server/current-user";
import { safeNextPath } from "@/lib/server/auth-redirect";
import { FIRST_PROFILE_ID, MISCONFIGURED_MESSAGE, runtimeMode, sessionCookieOptions } from "@/lib/server/runtime-mode";

const OWNED_TABLES = ["programs", "days", "blocks", "sets", "activities", "week_adjustments"];

/** Extracts each tagged SQL template passed to query(...) in the hosted repository. */
function repositoryStatements(source: string): Array<{ line: number; sql: string }> {
  const statements: Array<{ line: number; sql: string }> = [];
  const opener = /query\((?:ctx|tx), "[a-z-]+"\)`/g;
  for (let match = opener.exec(source); match; match = opener.exec(source)) {
    const start = match.index + match[0].length;
    let end = start;
    let depth = 0;
    for (; end < source.length; end += 1) {
      if (source.startsWith("${`", end)) depth += 1;
      else if (source.startsWith("`}", end) && depth > 0) { depth -= 1; end += 1; continue; }
      else if (source[end] === "`" && depth === 0) break;
    }
    statements.push({ line: source.slice(0, start).split("\n").length, sql: source.slice(start, end) });
  }
  return statements;
}

test("every hosted SQL statement scopes each owned table it touches to a profile", () => {
  const source = readFileSync(path.join(process.cwd(), "src/lib/server/production-data.ts"), "utf8");
  const statements = repositoryStatements(source);
  assert.ok(statements.length >= 40, `expected to find the repository's statements, found ${statements.length}`);
  const tablePattern = new RegExp(`\\b(?:from|join|into|update)\\s+(?:${OWNED_TABLES.join("|")})\\b`, "g");
  for (const { line, sql } of statements) {
    const tables = sql.match(tablePattern)?.length ?? 0;
    const scoped = sql.match(/\buser_id\b/g)?.length ?? 0;
    assert.ok(scoped >= tables, `production-data.ts:${line} touches ${tables} owned table reference(s) but mentions user_id ${scoped} time(s)`);
  }
});

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const resolved = path.join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(resolved);
    return entry.name === "route.ts" ? [resolved] : [];
  });
}

/**
 * The MCP endpoint is authorized by an OAuth access token, not the session
 * cookie, and its handler only delegates to src/lib/server/mcp. Its profile
 * scoping is checked by the MCP guard below instead. Exact path only: every
 * other route keeps the shape check.
 */
const MCP_ROUTE = path.join("src", "app", "api", "mcp", "route.ts");

test("every data API handler resolves the signed-in profile before touching the repository", () => {
  const files = routeFiles(path.join(process.cwd(), "src/app/api")).filter((file) => path.relative(process.cwd(), file) !== MCP_ROUTE);
  assert.ok(files.length >= 11);
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const handlers = source.match(/export async function (?:GET|POST|PUT|PATCH|DELETE)\b/g)?.length ?? 0;
    const repositoryCalls = source.match(/await (?:get|mutate|modify|write|adjust|publish)[A-Za-z]*\(/g)?.length ?? 0;
    const scopedCalls = source.match(/await (?:get|mutate|modify|write|adjust|publish)[A-Za-z]*\(userId\b/g)?.length ?? 0;
    // The profile is resolved as the first statement, before the request body or parameters are read.
    const authFirst = source.match(/\{\n\s+try \{\n\s+const userId = \(await requireUser\(\)\)\.id;/g)?.length ?? 0;
    assert.ok(handlers > 0, `${file} exports no handler`);
    assert.equal(repositoryCalls, handlers, `${file}: expected one repository call per handler`);
    assert.equal(scopedCalls, repositoryCalls, `${file}: a repository call does not take its profile from requireUser()`);
    assert.equal(authFirst, handlers, `${file}: a handler does not resolve the profile before anything else`);
  }
});

/** Each MCP tool and the runtime functions it may call. A tool with none never reads profile data. */
const MCP_TOOL_RUNTIME_CALLS: Record<string, string[]> = {
  get_today: ["getTodayDate", "getToday"],
  get_week_schedule: ["getTodayDate", "getWeekSchedule"],
  get_history: ["getHistory"],
  get_training_day: ["getHistory"],
  get_weekly_report: ["getWeeklyReport"],
  get_program: ["getProgram"],
  get_plan_format: [],
  validate_plan: [],
  save_plan: ["publishProgram"],
};

test("the MCP route only delegates, and takes no profile from anywhere but the verified token", () => {
  const route = readFileSync(path.join(process.cwd(), MCP_ROUTE), "utf8");
  assert.match(route, /return handleMcpRequest\(request\);/);
  assert.doesNotMatch(route, /runtime-training-data|production-data|training-data|requireUser|cookies/);
  assert.doesNotMatch(route, /export (?:async )?function (?:GET|PUT|PATCH|DELETE)\b/);

  const server = readFileSync(path.join(process.cwd(), "src/lib/server/mcp/server.ts"), "utf8");
  // The one place a tool's profile id comes from: the AuthInfo set by verifyAccessToken.
  assert.match(server, /const profileId = context\.http\?\.authInfo\?\.extra\?\.profileId;/);
  assert.match(server, /executeTool\(tool, args, \(\) => profileIdFrom\(context\), runtime\)/);
  assert.match(server, /const profileId = resolveProfileId\(\);\n\s+return await tool\.run\(tool\.inputSchema\.parse\(args\), profileId, runtime\);/);
});

test("every MCP tool passes the verified profile id first to exactly the runtime functions it wraps", () => {
  const source = readFileSync(path.join(process.cwd(), "src/lib/server/mcp/tools.ts"), "utf8");
  // Tools reach data only through the injected runtime, never by importing a repository.
  assert.doesNotMatch(source, /from "\.\.\/(?:production-data|training-data|profiles|production-database)"/);
  assert.match(source, /import type \* as runtimeTrainingData from "\.\.\/runtime-training-data";/);

  const blocks = source.split(/= defineTool\(\{/).slice(1);
  const found: Record<string, string[]> = {};
  for (const block of blocks) {
    const name = block.match(/name: "([a-z_]+)"/)?.[1];
    assert.ok(name, "a tool without a name");
    const calls = [...block.matchAll(/runtime\.([A-Za-z]+)\(([^,)]*)/g)];
    for (const [, fn, firstArgument] of calls) assert.equal(firstArgument, "profileId", `${name} calls ${fn} without the verified profile id first`);
    if (calls.length) assert.match(block, /run: async \([^)]*, profileId, runtime\) =>/, `${name} must take profileId from executeTool`);
    found[name] = calls.map(([, fn]) => fn);
  }
  assert.deepEqual(found, MCP_TOOL_RUNTIME_CALLS);
});

const profile = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.test", displayName: null };
const hosted = (overrides: Partial<RequireUserDependencies>): RequireUserDependencies => ({
  mode: () => "hosted",
  session: async () => ({ authUserId: "22222222-2222-4222-8222-222222222222", email: profile.email }),
  findProfile: async () => profile,
  ...overrides,
});

test("requireUser returns the single local profile without consulting a session when not hosted", async () => {
  const user = await requireUser({
    mode: () => "local",
    session: async () => { throw new Error("session must not be read locally"); },
    findProfile: async () => { throw new Error("profiles must not be read locally"); },
  });
  assert.equal(user.id, FIRST_PROFILE_ID);
});

test("requireUser rejects a missing session and an uninvited identity, and returns the linked profile", async () => {
  await assert.rejects(requireUser(hosted({ session: async () => null })), UnauthenticatedError);
  await assert.rejects(requireUser(hosted({ findProfile: async () => null })), NotInvitedError);
  const looked: string[] = [];
  const user = await requireUser(hosted({ findProfile: async (id) => { looked.push(id); return profile; } }));
  assert.deepEqual(user, profile);
  assert.deepEqual(looked, ["22222222-2222-4222-8222-222222222222"]);
});

test("a deployment without a database refuses to serve instead of falling back to the unauthenticated local profile", async () => {
  assert.equal(runtimeMode({}), "local");
  assert.equal(runtimeMode({ DATABASE_URL: "postgresql://x" }), "hosted");
  assert.equal(runtimeMode({ VERCEL: "1" }), "misconfigured");
  assert.equal(runtimeMode({ VERCEL: "1", DATABASE_URL: "postgresql://x" }), "hosted");
  await assert.rejects(requireUser(hosted({ mode: () => "misconfigured" })), /not configured/);
  const response = apiError(new Error(MISCONFIGURED_MESSAGE));
  assert.equal(response.status, 503);
  assert.deepEqual(sessionCookieOptions({ NODE_ENV: "production" }), { httpOnly: true, sameSite: "lax", secure: true, path: "/" });
  assert.equal(sessionCookieOptions({ NODE_ENV: "development" }).secure, false);
});

test("sign-in redirects stay on this site", () => {
  for (const hostile of ["//evil.example", "https://evil.example", "/\\evil.example", "evil", "", null, undefined, "/login?next=/", "/auth/callback"]) {
    assert.equal(safeNextPath(hostile), "/", String(hostile));
  }
  assert.equal(safeNextPath("/history/2026-09-07?x=1"), "/history/2026-09-07?x=1");
});

test("authentication failures map to 401 and 403 without leaking detail", async () => {
  const unauthenticated = apiError(new UnauthenticatedError());
  assert.equal(unauthenticated.status, 401);
  assert.deepEqual(await unauthenticated.json(), { error: { code: "UNAUTHENTICATED", message: "Sign in to continue." } });
  const uninvited = apiError(new NotInvitedError());
  assert.equal(uninvited.status, 403);
  assert.equal((await uninvited.json()).error.code, "NOT_INVITED");
});

test("invitations are only bound while Supabase refuses self-registration", async () => {
  process.env.SUPABASE_URL = "https://project.supabase.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  const { signupsAreDisabled } = await import("@/lib/server/supabase-server");
  const answering = (status: number, body: unknown): typeof fetch => async (input, init) => {
    assert.equal(String(input), "https://project.supabase.test/auth/v1/settings");
    assert.equal(new Headers(init?.headers).get("apikey"), "sb_publishable_test");
    return new Response(JSON.stringify(body), { status });
  };
  assert.equal(await signupsAreDisabled(answering(200, { disable_signup: true, external: { anonymous_users: false } })), true);
  assert.equal(await signupsAreDisabled(answering(200, { disable_signup: false })), false);
  assert.equal(await signupsAreDisabled(answering(200, { disable_signup: true, external: { anonymous_users: true } })), false);
  assert.equal(await signupsAreDisabled(answering(200, {})), false);
  assert.equal(await signupsAreDisabled(answering(500, { disable_signup: true })), false);
});
