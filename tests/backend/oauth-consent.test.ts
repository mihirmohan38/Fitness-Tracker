import assert from "node:assert/strict";
import test from "node:test";

import { NextRequest } from "next/server";

import { callbackDestination, callbackUrl, loginUrl, safeNextPath } from "@/lib/server/auth-redirect";
import { decideConsent, loadConsent, parseAuthorizationId, type OAuthConsentApi } from "@/lib/server/oauth-consent";

const SITE = "https://fitness.test";
const CONSENT = "/oauth/consent?authorization_id=auth_123-abc";

function hosted(): void {
  process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/unused";
  process.env.SUPABASE_URL = "https://project.supabase.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  delete process.env.VERCEL;
}

test("the proxy lets discovery through without a session and sends a signed-out consent visit to sign-in", async () => {
  hosted();
  const { proxy } = await import("@/proxy");
  for (const pathname of ["/.well-known/oauth-protected-resource/api/mcp", "/.well-known/oauth-protected-resource", "/api/mcp"]) {
    const response = await proxy(new NextRequest(`${SITE}${pathname}`));
    assert.equal(response.headers.get("location"), null, pathname);
    assert.equal(response.headers.get("x-middleware-next"), "1", pathname);
  }
  const redirect = await proxy(new NextRequest(`${SITE}${CONSENT}`));
  assert.equal(redirect.status, 307);
  const location = new URL(redirect.headers.get("location")!);
  assert.equal(location.pathname, "/login");
  assert.equal(location.searchParams.get("next"), CONSENT);
});

test("the consent URL survives sign-in: login form, emailed or Google callback link, and the callback's redirect", () => {
  // The login page puts safeNextPath(next) in a hidden field; the action builds the callback link from it.
  const next = safeNextPath(new URL(`${SITE}/login?next=${encodeURIComponent(CONSENT)}`).searchParams.get("next"));
  assert.equal(next, CONSENT);
  const callback = new URL(callbackUrl(SITE, next));
  assert.equal(callback.pathname, "/auth/callback");
  const destination = callbackDestination(new URL(`${callback.toString()}&code=one-time-code`), callback.searchParams.get("next"));
  assert.equal(`${destination.pathname}${destination.search}`, CONSENT);
  assert.equal(destination.origin, SITE);

  // Failures keep the destination too, so a second attempt still returns to the consent screen.
  assert.equal(new URL(loginUrl({ sent: "1" }, next), SITE).searchParams.get("next"), CONSENT);
  assert.equal(callbackUrl(SITE, "/"), `${SITE}/auth/callback`);
  assert.equal(callbackDestination(new URL(`${SITE}/auth/callback?code=x`), "//evil.example").toString(), `${SITE}/`);
});

test("authorization ids are accepted only in a plain form that cannot change the Supabase request path", () => {
  assert.equal(parseAuthorizationId("auth_123-abc"), "auth_123-abc");
  assert.equal(parseAuthorizationId("0f9b2c64-8f1e-4c51-9d7a-2b1a3c4d5e6f"), "0f9b2c64-8f1e-4c51-9d7a-2b1a3c4d5e6f");
  for (const hostile of ["", null, undefined, ["a", "b"], "../admin/users", "a/b", "a?b", "a b", "a%2Fb", "x".repeat(129)]) {
    assert.equal(parseAuthorizationId(hostile), null, String(hostile));
  }
});

type Details = Awaited<ReturnType<OAuthConsentApi["getAuthorizationDetails"]>>;

function api(details: Details, decision: Awaited<ReturnType<OAuthConsentApi["approveAuthorization"]>> = { data: { redirect_url: "https://claude.ai/api/mcp/auth_callback?code=c&state=s" }, error: null }) {
  const calls: string[] = [];
  const consentApi: OAuthConsentApi = {
    getAuthorizationDetails: async (id) => { calls.push(`details:${id}`); return details; },
    approveAuthorization: async (id, options) => { calls.push(`approve:${id}:${options?.skipBrowserRedirect}`); return decision; },
    denyAuthorization: async (id, options) => { calls.push(`deny:${id}:${options?.skipBrowserRedirect}`); return decision; },
  };
  return { consentApi, calls };
}

const pending = {
  authorization_id: "auth_123-abc",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  client: { id: "c1", name: "Claude", uri: "https://claude.ai", logo_uri: "" },
  user: { id: "u1", email: "a@example.test" },
  scope: "email",
};

test("a pending request shows who is asking and where the browser returns", async () => {
  const { consentApi, calls } = api({ data: pending, error: null });
  assert.deepEqual(await loadConsent("auth_123-abc", consentApi), {
    kind: "consent", authorizationId: "auth_123-abc", clientName: "Claude", redirectHost: "claude.ai",
    redirectUri: "https://claude.ai/api/mcp/auth_callback", email: "a@example.test",
  });
  assert.deepEqual(calls, ["details:auth_123-abc"]);
});

test("a request the person already approved goes straight back to the app", async () => {
  const { consentApi } = api({ data: { redirect_url: "https://claude.ai/api/mcp/auth_callback?code=c" }, error: null });
  assert.deepEqual(await loadConsent("auth_123-abc", consentApi), { kind: "redirect", url: "https://claude.ai/api/mcp/auth_callback?code=c" });
});

test("a missing, unknown or expired request shows an error and asks nothing of Supabase when the id is malformed", async () => {
  const failing = api({ data: null, error: { message: "authorization not found" } as never });
  assert.deepEqual(await loadConsent("auth_123-abc", failing.consentApi), { kind: "invalid" });
  const unused = api({ data: pending, error: null });
  assert.deepEqual(await loadConsent(null, unused.consentApi), { kind: "invalid" });
  assert.deepEqual(unused.calls, []);
  const scripted = api({ data: { redirect_url: "javascript:alert(1)" }, error: null });
  assert.deepEqual(await loadConsent("auth_123-abc", scripted.consentApi), { kind: "invalid" });
  const unnamed = api({ data: { ...pending, client: { ...pending.client, name: "" }, redirect_uri: "cursor://anysphere.cursor-mcp/oauth/callback" }, error: null });
  assert.deepEqual(await loadConsent("auth_123-abc", unnamed.consentApi), {
    kind: "consent", authorizationId: "auth_123-abc", clientName: "An unnamed app", redirectHost: "anysphere.cursor-mcp",
    redirectUri: "cursor://anysphere.cursor-mcp/oauth/callback", email: "a@example.test",
  });
});

test("a registered client name is shown as plain, bounded text", async () => {
  const name = `  Claude\u202E\u0000 ${"x".repeat(200)}  `;
  const { consentApi } = api({ data: { ...pending, client: { ...pending.client, name } }, error: null });
  const view = await loadConsent("auth_123-abc", consentApi);
  assert.equal(view.kind, "consent");
  if (view.kind !== "consent") return;
  assert.ok(view.clientName.length <= 60, String(view.clientName.length));
  assert.doesNotMatch(view.clientName, /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/);
  assert.ok(view.clientName.startsWith("Claude"));
});

test("the consent screen cannot be framed by another site", async () => {
  const { default: config } = await import("../../next.config");
  const rules = await config.headers!();
  const consent = rules.find((rule) => rule.source === "/oauth/consent");
  assert.ok(consent);
  const headers = Object.fromEntries(consent.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers["x-frame-options"], "DENY");
  assert.equal(headers["content-security-policy"], "frame-ancestors 'none'");
});

test("approve and deny return Supabase's redirect, never redirecting from the server library itself", async () => {
  const approved = api({ data: pending, error: null });
  assert.equal(await decideConsent("auth_123-abc", "approve", approved.consentApi), "https://claude.ai/api/mcp/auth_callback?code=c&state=s");
  assert.deepEqual(approved.calls, ["approve:auth_123-abc:true"]);

  const denied = api({ data: pending, error: null }, { data: { redirect_url: "https://claude.ai/cb?error=access_denied" }, error: null });
  assert.equal(await decideConsent("auth_123-abc", "deny", denied.consentApi), "https://claude.ai/cb?error=access_denied");
  assert.deepEqual(denied.calls, ["deny:auth_123-abc:true"]);

  const failed = api({ data: pending, error: null }, { data: null, error: { message: "expired" } as never });
  assert.equal(await decideConsent("auth_123-abc", "approve", failed.consentApi), null);
});
