import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { generateIngestToken, hashIngestToken, isIngestTokenFormat, sameTokenHash } from "@/lib/server/daily-numbers/ingest-token";
import { handleStepsIngest, MAX_INGEST_BODY_BYTES, type StepsIngestDependencies } from "@/lib/server/daily-numbers/ingest-route";
import { supabaseJwtVerifier, verifyAccessToken } from "@/lib/server/mcp/token";
import type { RuntimeMode } from "@/lib/server/runtime-mode";

const PROFILE = "11111111-1111-4111-8111-111111111111";
const TOKEN = generateIngestToken();

type Call = [name: string, ...args: unknown[]];

function fakeDependencies(mode: RuntimeMode = "hosted"): { dependencies: StepsIngestDependencies; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    dependencies: {
      mode: () => mode,
      resolveToken: async (token) => { calls.push(["resolveToken", token]); return token === TOKEN ? PROFILE : null; },
      setSteps: async (userId, input) => { calls.push(["setSteps", userId, input]); return { date: input.date ?? "2026-12-13", steps: input.steps, source: input.source }; },
    },
  };
}

function ingest(body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }): Request {
  return new Request("https://fitness.test/api/ingest/steps", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("ingest tokens are long, URL-safe, recognisable and stored only as a SHA-256 hash", () => {
  const token = generateIngestToken();
  assert.match(token, /^tl_ingest_[A-Za-z0-9_-]{43}$/, "32 random bytes, base64url");
  assert.notEqual(generateIngestToken(), token);
  assert.equal(isIngestTokenFormat(token), true);
  for (const junk of ["", "tl_ingest_", `${token}=`, token.toUpperCase(), `x${token}`, "tl_ingest_" + "a".repeat(42)]) assert.equal(isIngestTokenFormat(junk), false, junk);
  const hash = hashIngestToken(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hashIngestToken(token), hash);
  assert.equal(sameTokenHash(hash, hashIngestToken(token)), true);
  assert.equal(sameTokenHash(hash, hashIngestToken(generateIngestToken())), false);
  assert.equal(sameTokenHash(hash, "short"), false);
});

test("a request without a token, or with a wrong one, gets 401 with no detail and writes nothing", async () => {
  for (const headers of [{} as Record<string, string>, { authorization: "" }, { authorization: `Basic ${TOKEN}` }, { authorization: TOKEN }, { authorization: "Bearer " }]) {
    const { dependencies, calls } = fakeDependencies();
    const response = await handleStepsIngest(ingest({ steps: 100 }, headers), dependencies);
    assert.equal(response.status, 401, JSON.stringify(headers));
    assert.equal(response.headers.get("www-authenticate"), "Bearer");
    assert.equal(await response.text(), "Unauthorized.");
    assert.deepEqual(calls, [], "no token lookup without a bearer token");
  }
  const { dependencies, calls } = fakeDependencies();
  const wrong = generateIngestToken();
  const response = await handleStepsIngest(ingest({ steps: 100 }, { authorization: `Bearer ${wrong}` }), dependencies);
  assert.equal(response.status, 401);
  assert.equal(await response.text(), "Unauthorized.");
  assert.deepEqual(calls, [["resolveToken", wrong]]);
});

test("a valid token records the steps as an automation for the token's profile only", async () => {
  const { dependencies, calls } = fakeDependencies();
  const response = await handleStepsIngest(ingest({ date: "2026-12-12", steps: 10_432 }), dependencies);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { saved: true, date: "2026-12-12", steps: 10_432 });
  assert.deepEqual(calls, [["resolveToken", TOKEN], ["setSteps", PROFILE, { date: "2026-12-12", steps: 10_432, source: "automation" }]]);

  const defaulted = fakeDependencies();
  const today = await handleStepsIngest(ingest({ steps: 0 }, { authorization: `bearer  ${TOKEN}` }), defaulted.dependencies);
  assert.equal(today.status, 200);
  assert.deepEqual(defaulted.calls.at(-1), ["setSteps", PROFILE, { steps: 0, source: "automation" }], "the date defaults to the profile's today in the repository");
});

test("the body names nothing but the date and the steps", async () => {
  const bodies: unknown[] = [
    { steps: 100, userId: "22222222-2222-4222-8222-222222222222" }, { steps: 100, profileId: PROFILE }, { steps: 100, source: "manual" },
    { steps: -1 }, { steps: 200_001 }, { steps: 12.5 }, { steps: "100" }, {}, { date: "2026-02-30", steps: 1 }, [], null,
  ];
  for (const body of bodies) {
    const { dependencies, calls } = fakeDependencies();
    const response = await handleStepsIngest(ingest(body), dependencies);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).error.code, "INVALID_INPUT");
    assert.deepEqual(calls.map(([name]) => name), ["resolveToken"], `${JSON.stringify(body)} reached setSteps`);
  }
  const { dependencies } = fakeDependencies();
  const broken = await handleStepsIngest(ingest("{ steps: 1"), dependencies);
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).error.code, "INVALID_JSON");
});

test("an oversized body is refused with 413, by its declared length or as it streams", async () => {
  const declared = fakeDependencies();
  const big = JSON.stringify({ steps: 1, padding: "x".repeat(MAX_INGEST_BODY_BYTES) });
  const byHeader = await handleStepsIngest(ingest(big, { authorization: `Bearer ${TOKEN}`, "content-length": String(big.length) }), declared.dependencies);
  assert.equal(byHeader.status, 413);
  assert.deepEqual(declared.calls, [], "refused before any lookup");
  const anonymous = await handleStepsIngest(ingest(big, { "content-length": String(big.length) }), declared.dependencies);
  assert.equal(anonymous.status, 401, "without a token the answer is 401, whatever the size");

  const streamed = fakeDependencies();
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let index = 0; index < 10; index += 1) controller.enqueue(encoder.encode("x".repeat(1024)));
      controller.close();
    },
  });
  const request = new Request("https://fitness.test/api/ingest/steps", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body, duplex: "half" } as RequestInit);
  const response = await handleStepsIngest(request, streamed.dependencies);
  assert.equal(response.status, 413);
  assert.deepEqual(streamed.calls.map(([name]) => name), ["resolveToken"]);
  assert.ok(MAX_INGEST_BODY_BYTES <= 8192, "a few KB at most");
});

test("the endpoint exists only in hosted mode", async () => {
  const local = fakeDependencies("local");
  const missing = await handleStepsIngest(ingest({ steps: 1 }), local.dependencies);
  assert.equal(missing.status, 404);
  assert.deepEqual(local.calls, []);
  const misconfigured = fakeDependencies("misconfigured");
  assert.equal((await handleStepsIngest(ingest({ steps: 1 }), misconfigured.dependencies)).status, 503);
  assert.deepEqual(misconfigured.calls, []);
});

test("a storage failure is reported without detail", async () => {
  const { dependencies } = fakeDependencies();
  const failing: StepsIngestDependencies = { ...dependencies, resolveToken: async () => { throw new Error("connect ECONNREFUSED 10.0.0.1:5432"); } };
  const response = await handleStepsIngest(ingest({ steps: 1 }), failing);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /10\.0\.0\.1|ECONNREFUSED/);
});

test("the real route answers 404 locally, 503 misconfigured and 401 for a hosted request without a valid token", async () => {
  const { POST } = await import("@/app/api/ingest/steps/route");
  const saved = { DATABASE_URL: process.env.DATABASE_URL, VERCEL: process.env.VERCEL };
  try {
    delete process.env.DATABASE_URL;
    delete process.env.VERCEL;
    assert.equal((await POST(ingest({ steps: 1 }))).status, 404);
    process.env.VERCEL = "1";
    assert.equal((await POST(ingest({ steps: 1 }))).status, 503);
    delete process.env.VERCEL;
    // Unreachable database: a missing or malformed token must be refused before any query.
    process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/unused";
    assert.equal((await POST(ingest({ steps: 1 }, {}))).status, 401);
    assert.equal((await POST(ingest({ steps: 1 }, { authorization: "Bearer tl_ingest_short" }))).status, 401);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("the ingest route only delegates, and the handler acts only through the token lookup and setSteps", () => {
  const route = readFileSync(path.join(process.cwd(), "src/app/api/ingest/steps/route.ts"), "utf8");
  assert.match(route, /return handleStepsIngest\(request\);/);
  assert.doesNotMatch(route, /runtime-training-data|production-data|training-data|daily-numbers\/(?:postgres|sqlite|runtime)|requireUser|cookies/);
  assert.doesNotMatch(route, /export (?:async )?function (?:GET|PUT|PATCH|DELETE)\b/);

  const handler = readFileSync(path.join(process.cwd(), "src/lib/server/daily-numbers/ingest-route.ts"), "utf8");
  // The profile id comes only from the token lookup, and is the first argument of the one write.
  assert.match(handler, /const profileId = await dependencies\.resolveToken\(token\);/);
  assert.match(handler, /await dependencies\.setSteps\(profileId, \{ \.\.\.body, source: "automation" \}\)/);
  const used = [...handler.matchAll(/dependencies\.([A-Za-z]+)\(/g)].map(([, name]) => name);
  assert.deepEqual([...new Set(used)].sort(), ["mode", "resolveToken", "setSteps"]);
  assert.doesNotMatch(handler, /requireUser|cookies|getDailyNumbers|addFoodEntry|setTargets|updateFoodEntry|deleteFoodEntry|getFoodEntries/);
});

test("an ingest token is never accepted as a session or an MCP access token", async () => {
  // requireUser reads only the Supabase session cookies, never an Authorization header.
  for (const file of ["src/lib/server/current-user.ts", "src/lib/server/supabase-server.ts"]) {
    const source = readFileSync(path.join(process.cwd(), file), "utf8");
    assert.doesNotMatch(source, /authorization|ingest/i, file);
  }
  // The MCP endpoint verifies a Supabase-signed JWT; an ingest token is not one.
  const looked: string[] = [];
  const verifyJwt = supabaseJwtVerifier({ url: "https://project.supabase.test", key: "sb_publishable_test", fetch: async () => Response.json({ msg: "invalid JWT" }, { status: 401 }) });
  await assert.rejects(
    verifyAccessToken(TOKEN, { issuer: "https://project.supabase.test/auth/v1", verifyJwt, findProfile: async (id) => { looked.push(id); return null; }, now: () => Math.floor(Date.now() / 1000) }),
    (error: Error) => /invalid/i.test(error.message),
  );
  assert.deepEqual(looked, []);
});
