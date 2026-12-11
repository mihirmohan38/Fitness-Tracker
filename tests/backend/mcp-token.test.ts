import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";

import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";

import { supabaseJwtVerifier, verifyAccessToken, type AccessTokenDependencies } from "@/lib/server/mcp/token";
import type { Profile } from "@/lib/server/profiles";

const SUPABASE_URL = "https://project.supabase.test";
const ISSUER = `${SUPABASE_URL}/auth/v1`;
const AUTH_USER = "22222222-2222-4222-8222-222222222222";
const profile: Profile = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.test", displayName: null };
const now = () => Math.floor(Date.now() / 1000);

const base64url = (value: Uint8Array | string) => Buffer.from(value).toString("base64url");

interface SigningKey { kid: string; privateKey: CryptoKey; jwk: Record<string, unknown> }

async function signingKey(kid: string): Promise<SigningKey> {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.publicKey);
  return { kid, privateKey: pair.privateKey, jwk: { ...jwk, kid, alg: "ES256", use: "sig" } };
}

async function sign(key: SigningKey, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const head = base64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid: key.kid, ...header }));
  const body = base64url(JSON.stringify(claims));
  const signature = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key.privateKey, Buffer.from(`${head}.${body}`));
  return `${head}.${body}.${base64url(new Uint8Array(signature))}`;
}

const claims = (overrides: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  sub: AUTH_USER,
  aud: "authenticated",
  role: "authenticated",
  client_id: "9a8b7c6d-0000-4000-8000-000000000000",
  scope: "email",
  iat: now() - 60,
  exp: now() + 3600,
  ...overrides,
});

/** Serves the JWKS from memory and refuses every other request, so no test touches the network. */
function offlineFetch(keys: Record<string, unknown>[], requests: string[]): typeof fetch {
  return async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    requests.push(url);
    if (url === `${ISSUER}/.well-known/jwks.json`) return Response.json({ keys });
    return Response.json({ code: 401, error_code: "bad_jwt", msg: "invalid JWT" }, { status: 401 });
  };
}

let keyCount = 0;

async function setup(findProfile: AccessTokenDependencies["findProfile"] = async () => profile) {
  // supabase-js caches signing keys per process, so every setup uses a fresh key id.
  const key = await signingKey(`key-${(keyCount += 1)}`);
  const requests: string[] = [];
  const looked: string[] = [];
  const deps: AccessTokenDependencies = {
    issuer: ISSUER,
    verifyJwt: supabaseJwtVerifier({ url: SUPABASE_URL, key: "sb_publishable_test", fetch: offlineFetch([key.jwk], requests) }),
    findProfile: async (authUserId) => { looked.push(authUserId); return findProfile(authUserId); },
    now,
  };
  return { key, deps, requests, looked };
}

async function rejected(promise: Promise<unknown>, code: string = OAuthErrorCode.InvalidToken): Promise<string> {
  try {
    await promise;
  } catch (error) {
    assert.ok(OAuthError.isInstance(error), `expected an OAuthError, got ${String(error)}`);
    assert.equal((error as OAuthError).code, code);
    return (error as OAuthError).message;
  }
  assert.fail("expected the token to be rejected");
}

test("a valid Supabase access token resolves to the invited profile, verified against the JWKS", async () => {
  const { key, deps, requests, looked } = await setup();
  const token = await sign(key, claims());
  const auth = await verifyAccessToken(token, deps);
  assert.ok(auth);
  assert.equal(auth.token, token);
  assert.equal(auth.clientId, "9a8b7c6d-0000-4000-8000-000000000000");
  assert.deepEqual(auth.scopes, ["email"]);
  assert.equal(typeof auth.expiresAt, "number");
  assert.deepEqual(auth.extra, { profileId: profile.id });
  assert.deepEqual(looked, [AUTH_USER]);
  assert.deepEqual(requests, [`${ISSUER}/.well-known/jwks.json`]);
});

test("a missing token yields no identity, so the route answers 401", async () => {
  const { deps, looked } = await setup();
  assert.equal(await verifyAccessToken(undefined, deps), undefined);
  assert.equal(await verifyAccessToken("", deps), undefined);
  assert.deepEqual(looked, []);
});

test("expired, foreign, forged and malformed tokens are rejected before any profile lookup", async () => {
  const { key, deps, looked } = await setup();
  const other = await signingKey(key.kid);

  await rejected(verifyAccessToken(await sign(key, claims({ exp: now() - 5 })), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ iss: "https://other.supabase.test/auth/v1" })), deps));
  await rejected(verifyAccessToken(await sign(other, claims()), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ sub: undefined })), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ sub: "not-a-uuid" })), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ role: "anon" })), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ role: "service_role" })), deps));
  await rejected(verifyAccessToken("not.a.jwt", deps));
  await rejected(verifyAccessToken("garbage", deps));
  assert.deepEqual(looked, []);
});

test("only tokens issued through an OAuth grant are accepted; a browser session token is not", async () => {
  const { key, deps, looked } = await setup();
  await rejected(verifyAccessToken(await sign(key, claims({ client_id: undefined })), deps));
  await rejected(verifyAccessToken(await sign(key, claims({ client_id: "" })), deps));
  assert.deepEqual(looked, []);
});

test("a token signed with a shared secret is checked with Supabase and rejected when Supabase refuses it", async () => {
  const { deps, requests } = await setup();
  const head = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64url(JSON.stringify(claims()));
  await rejected(verifyAccessToken(`${head}.${body}.${base64url("forged")}`, deps));
  assert.deepEqual(requests, [`${ISSUER}/user`]);
});

test("a valid token for an identity with no invitation is rejected", async () => {
  const { key, deps, looked } = await setup(async () => null);
  const message = await rejected(verifyAccessToken(await sign(key, claims()), deps));
  assert.match(message, /not been invited/);
  assert.deepEqual(looked, [AUTH_USER]);
});

test("an outage reaching Supabase is a server error, so clients keep their credentials", async () => {
  const { key, deps } = await setup();
  const token = await sign(key, claims());
  const down: AccessTokenDependencies = {
    ...deps,
    verifyJwt: supabaseJwtVerifier({ url: SUPABASE_URL, key: "sb_publishable_test", fetch: async () => { throw new TypeError("fetch failed"); } }),
  };
  // A fresh key id is not cached, so verification has to fetch the JWKS.
  const unseen = await sign(await signingKey("never-cached"), claims());
  await rejected(verifyAccessToken(unseen, down), OAuthErrorCode.ServerError);
  const unavailable: AccessTokenDependencies = {
    ...deps,
    verifyJwt: supabaseJwtVerifier({ url: SUPABASE_URL, key: "sb_publishable_test", fetch: async () => new Response("bad gateway", { status: 502 }) }),
  };
  await rejected(verifyAccessToken(await sign(await signingKey("never-cached-2"), claims()), unavailable), OAuthErrorCode.ServerError);
  assert.ok(await verifyAccessToken(token, deps));
});

test("a database failure during the profile lookup is a server error, not an invalid token", async () => {
  const { key, deps } = await setup(async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:5432"); });
  const message = await rejected(verifyAccessToken(await sign(key, claims()), deps), OAuthErrorCode.ServerError);
  assert.doesNotMatch(message, /ECONNREFUSED|5432/);
});
