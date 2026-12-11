import assert from "node:assert/strict";
import test from "node:test";

/** The real route modules, in each runtime mode. No request here reaches the network or a database. */

const SITE = "https://fitness.test";
const ISSUER = "https://project.supabase.test/auth/v1";

function hosted(): void {
  process.env.DATABASE_URL = "postgresql://unused@127.0.0.1:1/unused";
  process.env.SUPABASE_URL = "https://project.supabase.test";
  process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  process.env.SITE_URL = SITE;
  delete process.env.VERCEL;
}

function local(): void {
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
}

function misconfigured(): void {
  delete process.env.DATABASE_URL;
  process.env.VERCEL = "1";
}

const initialize = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } });

function mcpRequest(headers: Record<string, string> = {}, body = initialize): Request {
  return new Request("http://internal.vercel/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body,
  });
}

test("in hosted mode an MCP request without a token gets 401 and a challenge naming the resource metadata", async () => {
  hosted();
  const { POST } = await import("@/app/api/mcp/route");
  const response = await POST(mcpRequest());
  assert.equal(response.status, 401);
  const challenge = response.headers.get("www-authenticate") ?? "";
  assert.match(challenge, /^Bearer /);
  assert.match(challenge, /error="invalid_token"/);
  assert.match(challenge, new RegExp(`resource_metadata="${SITE}/\\.well-known/oauth-protected-resource/api/mcp"`));
});

test("in hosted mode an undecodable token gets 401 invalid_token", async () => {
  hosted();
  const { POST } = await import("@/app/api/mcp/route");
  for (const token of ["garbage", "a.b.c"]) {
    const response = await POST(mcpRequest({ authorization: `Bearer ${token}` }));
    assert.equal(response.status, 401, token);
    assert.match(response.headers.get("www-authenticate") ?? "", /error="invalid_token"/);
  }
});

test("a request declaring more than 1 MB is refused before it is read", async () => {
  hosted();
  const { POST } = await import("@/app/api/mcp/route");
  const response = await POST(mcpRequest({ "content-length": String(1_048_577) }, "not json"));
  assert.equal(response.status, 413);
});

test("the MCP endpoint is disabled in local mode and refuses to serve on a misconfigured deployment", async () => {
  const { POST } = await import("@/app/api/mcp/route");
  local();
  assert.equal((await POST(mcpRequest())).status, 404);
  misconfigured();
  assert.equal((await POST(mcpRequest())).status, 503);
});

test("protected resource metadata names the MCP endpoint and Supabase Auth, at both well-known paths", async () => {
  hosted();
  const suffixed = await import("@/app/.well-known/oauth-protected-resource/api/mcp/route");
  const root = await import("@/app/.well-known/oauth-protected-resource/route");
  for (const [route, url] of [[suffixed, `${SITE}/.well-known/oauth-protected-resource/api/mcp`], [root, `${SITE}/.well-known/oauth-protected-resource`]] as const) {
    const response = route.GET(new Request(url));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.deepEqual(await response.json(), { resource: `${SITE}/api/mcp`, authorization_servers: [ISSUER] });
    assert.equal(route.OPTIONS().status, 200);
  }
  local();
  assert.equal(suffixed.GET(new Request(`${SITE}/.well-known/oauth-protected-resource/api/mcp`)).status, 404);
  misconfigured();
  assert.equal(root.GET(new Request(`${SITE}/.well-known/oauth-protected-resource`)).status, 503);
});
