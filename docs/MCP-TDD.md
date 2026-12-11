# MCP server: technical design

Status: implemented on `feat/mcp-server`; needs the Supabase setup in
[MCP.md](MCP.md) before it works. Last updated: 2026-12-11.

## Goal

Let each invited person connect their own Claude or ChatGPT to their
Training Log, so the AI can read their training data and save training plans
for them. This builds on [MULTI-USER-TDD.md](MULTI-USER-TDD.md) (profiles,
invite-only sign-in) and [PER-USER-PLANS-TDD.md](PER-USER-PLANS-TDD.md)
(`publishProgram`, `validatePlan`).

## Non-goals

- Logging workouts, sets or notes, or swapping days, through MCP.
- An in-app list of connected apps, or revoking a grant from the app.
- Running our own authorization server.

## Decisions

### 1. Streamable HTTP inside the app, stateless, with mcp-handler 2

`POST /api/mcp` is served by `mcp-handler` 2.5 on `@modelcontextprotocol/server`
2.5 (MCP SDK v2), Node.js runtime. mcp-handler 2 requires SDK v2, not
`@modelcontextprotocol/sdk` 1.x. It serves the 2026-07-28 protocol and falls
back to stateless Streamable HTTP for 2025-era clients. No sessions, no SSE
stream, no Redis. Only POST is exported; GET and DELETE get Next.js's 405.

Why: one deployment, no extra service, and the same repository and profile
code as the app. Stateless fits Vercel functions.

### 2. Supabase Auth is the authorization server

The protected resource metadata (RFC 9728) lists one authorization server,
`<SUPABASE_URL>/auth/v1`. The resource is `<SITE_URL>/api/mcp`. It is served
at both paths MCP clients try:

- `/.well-known/oauth-protected-resource/api/mcp`, the RFC 9728 location for
  a resource at `/api/mcp`. Every 401 names this one in `resource_metadata`.
- `/.well-known/oauth-protected-resource`, the root fallback clients try when
  a 401 carries no metadata URL.

Both answer 404 in local mode and 503 on a misconfigured deployment. The proxy
treats `/.well-known/` as public.

Why: sign-in, invitations and sessions already live in Supabase Auth, so the
OAuth grant is tied to the same identity the app uses.

### 3. Tokens are verified locally, then mapped to an invited profile

`verifyAccessToken` (`src/lib/server/mcp/token.ts`):

1. Signature and expiry with `supabase.auth.getClaims(token)` on a client that
   keeps no session and reads no cookies. With an asymmetric signing key this
   uses the cached JWKS; with HS256 supabase-js asks Supabase Auth.
2. `iss` equals `<SUPABASE_URL>/auth/v1`; `sub` is a UUID; `role` is
   `authenticated`; `exp` is in the future.
3. `client_id` is present. Supabase adds it only to tokens issued through its
   OAuth server, so a browser session token copied from a cookie is refused.
4. `findProfileByAuthUser(sub)`. No profile: 401 "not been invited". A database
   error, or Supabase being unreachable while checking the token: 500, not
   401, so clients keep their credentials.

The profile id is placed in `AuthInfo.extra.profileId` and is the only user
id any tool sees. Tools take no user id or email argument.

The audience is not checked: Supabase issues `aud: authenticated` and does not
support resource indicators (RFC 8707), so the MCP spec's audience binding
cannot be met. Requiring `client_id` and the issuer is the closest available
check.

Why the dependency injection: tests sign real ES256 tokens and serve the JWKS
from memory, so the actual `getClaims` path is exercised without a network.

### 4. Local mode has no MCP endpoint

With no `DATABASE_URL` there is no sign-in and one implicit profile.
Exposing that on `/api/mcp` would hand an unauthenticated client the data, so
the endpoint and metadata answer 404. A deployment without a database answers
503, as the rest of the app does.

### 5. Tools wrap exactly one runtime function each, with the token's profile first

`src/lib/server/mcp/tools.ts` defines the nine tools (sixteen since the daily
numbers tools were added; see [DAILY-NUMBERS-TDD.md](DAILY-NUMBERS-TDD.md)). `executeTool` resolves
the profile from the verified token, parses the arguments with the tool's zod
schema, then calls `run(args, profileId, runtime)`. Every read goes through
`runtime-training-data`, so the existing budgeted repository reads and their
contracts apply; no tool has SQL. `get_today` and `get_week_schedule` add one
`getTodayDate` statement when no date is given.

Results are compact JSON text plus the same object as `structuredContent`.
Errors go through `apiError`, so a tool error has the same code and message
as the HTTP API, and an unknown error is logged and returned as
`INTERNAL_ERROR` with no detail.

`save_plan` is `readOnlyHint: false`, `destructiveHint: false`,
`idempotentHint: true`. Its description tells the model to read the format,
validate, use a new `id` and `version`, and get the person's confirmation.

### 6. The plan format ships with the function

`get_plan_format` reads `docs/PLAN-FORMAT.md` at runtime.
`next.config.ts` lists the file in `outputFileTracingIncludes` for `/api/mcp`,
and `pnpm build` shows it in `.next/server/app/api/mcp/route.js.nft.json`.
The test compares the served text with the file and checks the config entry.

Why not a generated module: a second copy of a 600-line document in the
repository, and a regeneration step people forget.

### 7. A consent screen at /oauth/consent

Supabase sends the browser to `<Site URL>/oauth/consent?authorization_id=…`.
The page (server component and server actions, like `/login`):

- requires a signed-in, invited person; signed-out visits go to
  `/login?next=<the consent URL>`, and `next` now also survives a failed
  callback;
- accepts only a plain `authorization_id` (`[A-Za-z0-9_-]{1,128}`), because
  supabase-js puts it into the request path unencoded;
- shows the app's name (control and bidirectional characters removed, at
  most 60 characters), the host and full URL it returns to, the signed-in
  email, and what it can and cannot do; Allow access is the one filled
  action, Deny is secondary;
- cannot be framed (`X-Frame-Options: DENY`, `frame-ancestors 'none'`);
- redirects at once to Supabase's `redirect_url` when consent was already
  given, and after Approve or Deny; refuses `javascript:` and similar URLs;
- shows "Request expired." for an unknown or expired id.

## Tests

- `tests/backend/mcp-token.test.ts`: valid token to profile; missing token;
  expired, wrong issuer, bad signature, missing or malformed `sub`, wrong
  role, malformed; no `client_id`; HS256 refused by Supabase; uninvited
  identity; database failure and Supabase outage are server errors.
- `tests/backend/mcp-tools.test.ts`: each tool calls the right runtime
  function with the profile first; date, range, Sunday and paging validation;
  `validate_plan` never touches the repository; `save_plan` maps validation
  and conflict errors; domain errors map without leaking; no profile, no read;
  no user/email arguments; the plan format matches the doc and is traced.
- `tests/backend/mcp-protocol.test.ts`: `initialize`, `tools/list` (nine
  tools, only `save_plan` writes) and `tools/call` over local SQLite, with
  only token verification stubbed; an invalid plan writes nothing.
- `tests/backend/mcp-route.test.ts`: the real route answers 401 with
  `WWW-Authenticate` in hosted mode, 404 locally, 503 misconfigured, 413 over
  1 MB; both metadata routes.
- `tests/backend/oauth-consent.test.ts`: the proxy lets `/.well-known/` and
  `/api/mcp` through and sends signed-out consent visits to `/login` with
  `next`; `next` survives login and the callback; consent page states;
  client names sanitized; anti-framing headers; approve and deny.
- `tests/backend/profile-scope.test.ts`: the MCP route is excluded from the
  route-shape guard by exact path, and a new guard checks that every tool
  passes `profileId` first to exactly the functions listed for it.
- `tests/postgres/mcp.test.ts`: two profiles; each token reads and saves only
  its own plan through the hosted repository; an uninvited identity gets 401.

## Open questions

- Supabase's OAuth server is beta and was disabled when this was written, so
  nothing here has run against it. The claim names (`client_id`), the
  `authorization_id` format and the already-consented response come from the
  Supabase docs and supabase-js 2.120 types.
- Dynamic client registration lets anyone register a client with any name.
  The consent screen shows the redirect host, but a person can still be
  fooled. Pre-registered clients would close this, at the cost of manual
  setup per AI app. Supabase does not document Client ID Metadata Documents,
  which the 2026-07-28 MCP spec prefers over registration.
- No audience binding (see decision 3). Any OAuth client the person approved
  for this Supabase project can call the MCP server.
- No in-app way to see or revoke grants. supabase-js has
  `auth.oauth.listGrants` and `revokeGrant`; a "Connected apps" section would
  use them.
- No rate limit on `/api/mcp` beyond what Vercel and Supabase apply. A token
  with an unknown key id makes supabase-js fetch the JWKS again, so a flood
  of forged tokens causes outbound requests to Supabase. A Vercel WAF rate
  limit on `/api/mcp` would bound it.
- Scopes are not checked. Supabase's scopes (`openid`, `email`, `profile`,
  `phone`) only shape ID tokens and do not describe data access, so a token
  with any scope gets the full tool set the consent screen describes.
- An allowlist of redirect hosts (for example `claude.ai`, `chatgpt.com`)
  enforced on the consent screen would stop look-alike registered clients,
  but would also block other MCP clients.
