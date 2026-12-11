# MCP server

A person can connect their own Claude or ChatGPT to their Training Log. The
AI can then read their training data, save training plans for them, and
record their food, steps and daily targets ([DAILY-NUMBERS.md](DAILY-NUMBERS.md)). It is
a remote MCP (Model Context Protocol) server inside this app, at:

```
https://<SITE_URL host>/api/mcp
```

Production: `https://fitness.macvdev.com/api/mcp`.

Each person signs in with their own invited account and approves the app on
a consent screen. The AI only ever sees that person's data. Design:
[MCP-TDD.md](MCP-TDD.md).

## Tools

| Tool | What it does | Writes |
| --- | --- | --- |
| `get_today` | One day: planned workouts with prescriptions, what is recorded, required-work progress and the week around it. Defaults to today. | No |
| `get_week_schedule` | One Sunday–Saturday week: each day's workouts and which days can be swapped. Defaults to this week. | No |
| `get_history` | Recorded training days, most recent first. 1–50 per call (default 10), with paging. | No |
| `get_training_day` | Everything recorded on one date. | No |
| `get_weekly_report` | Summary of 1–14 days: required work done, sessions, missing fields, symptom notes. | No |
| `get_program` | The active plan JSON and its rotations. | No |
| `get_plan_format` | The full text of [PLAN-FORMAT.md](PLAN-FORMAT.md). | No |
| `validate_plan` | Checks a plan against every rule; never saves. | No |
| `save_plan` | Saves a plan and makes it active, as `POST /api/program` does. | Yes |
| `get_daily_numbers` | Steps, summed food and targets for 1–14 days (default: the 7 days ending today). Unrecorded days are nulls. | No |
| `get_food_entries` | One day's food entries with their ids, oldest first. Defaults to today. | No |
| `log_food` | Records one food entry: label, calories, protein, carbs and fat. The model is told to estimate honestly, say so, log one entry per meal or item, never invent meals and ask about portions. | Yes (not idempotent) |
| `update_food_entry` | Corrects the given fields of one entry by id. | Yes |
| `delete_food_entry` | Deletes one entry by id. | Yes (destructive) |
| `set_steps` | Records a day's step count, replacing that day's number (source `assistant`). | Yes |
| `set_daily_targets` | Sets or clears daily targets; omitted targets are unchanged. The model is told to confirm first and give no medical or dietary advice. | Yes |

All dates are `YYYY-MM-DD` in the active plan's time zone. Errors come back as
tool errors with the same codes and wording as the HTTP API (`NO_PROGRAM`,
`BEFORE_PROGRAM_START`, `INVALID_PLAN` with its issues, `PLAN_CONFLICT`,
`INVALID_INPUT`, `DATE_OUT_OF_RANGE`, `NOT_FOUND`). Daily numbers can be
written for dates from 400 days before today to 1 day after it.

## What the AI can and cannot access

It can read the signed-in person's plan, schedule, recorded workouts, sets,
activities, notes, symptom notes, weekly reviews, steps, food entries and
daily targets; save new plans for them; and add, correct and delete their food
entries, record their steps and set their daily targets. A saved plan becomes
active at once; recorded training is never changed.

It cannot log, edit or delete workouts, sets or notes, swap days, read
anyone else's data, or act as anyone but the person who approved it. The
person is identified only by the access token; no tool takes a user id or
email.

## One-time Supabase setup

The OAuth 2.1 server is a Supabase Auth feature in beta. Until it is enabled,
the MCP endpoint answers every request with 401 and no client can connect.

In the Supabase dashboard:

1. **Authentication → OAuth Server**: enable the OAuth 2.1 server.
2. Same page: set **Authorization Path** to `/oauth/consent`.
3. Same page: enable **dynamic client registration**. Claude and ChatGPT
   register themselves this way. It also lets any MCP client register with
   the project; see [Known limits](#known-limits).
4. **Authentication → URL Configuration**: check that **Site URL** is the
   same as `SITE_URL`. Supabase sends people to Site URL + Authorization
   Path, so the consent screen must be at `<SITE_URL>/oauth/consent`.
5. Recommended: switch the project to an asymmetric JWT signing key (ES256
   or RS256). Supabase signs with HS256 by default. With an asymmetric key,
   tokens are verified against the published keys without a call to
   Supabase; with HS256 every MCP request asks Supabase Auth instead.
   Supabase also needs an asymmetric key to issue ID tokens if a client asks
   for the `openid` scope.

The steps in [DEPLOYMENT.md](DEPLOYMENT.md) still apply (sign-ups off,
`<SITE_URL>/auth/callback` allowed).

Check it worked:

```bash
# Supabase's metadata: JSON whose "issuer" is <SUPABASE_URL>/auth/v1
curl https://<project-ref>.supabase.co/.well-known/oauth-authorization-server/auth/v1

# This app's metadata: "resource" is <SITE_URL>/api/mcp
curl https://fitness.macvdev.com/.well-known/oauth-protected-resource/api/mcp

# 401 with WWW-Authenticate: Bearer ... resource_metadata="..."
curl -i -X POST https://fitness.macvdev.com/api/mcp
```

## Environment variables

No new variables. The MCP server uses the existing ones:

| Variable | Used for |
| --- | --- |
| `SUPABASE_URL` | The issuer, `<SUPABASE_URL>/auth/v1`, which must equal the `issuer` in Supabase's metadata; and the signing keys. |
| `SUPABASE_PUBLISHABLE_KEY` | Fetching signing keys and the consent calls. |
| `SITE_URL` | The resource URL `<SITE_URL>/api/mcp` and the metadata URL. Required on Vercel. |
| `DATABASE_URL` | Profile lookup and data. Without it the endpoint is off (local) or 503 (deployment). |

## Connect Claude

1. Open [Connectors](https://claude.ai/customize/connectors), select **Add**,
   then **Add custom connector**.
2. Enter a name and the URL `https://fitness.macvdev.com/api/mcp`, then
   **Continue**.
3. For the OAuth client, use **Automatic registration (DCR)** if Claude does
   not pick it. Supabase does not document support for Claude's published
   client (CIMD).
4. **Add**, then **Connect**. Sign in with the invited email if asked,
   check the consent screen and choose **Allow access**.

On Team and Enterprise plans an Owner adds the connector for the
organization and each member connects with their own account. Source:
[Claude: add a connector that isn't in the directory](https://claude.com/docs/connectors/custom/add-unlisted).

## Connect ChatGPT

1. Open [ChatGPT Plugins](https://chatgpt.com/plugins), select the plus
   button, then **Add custom MCP server**.
2. Enter a name, a description and the URL
   `https://fitness.macvdev.com/api/mcp`.
3. Choose OAuth for authentication, accept the warning and select
   **Create as a plugin**.
4. Sign in and allow access on the consent screen.

Account and workspace policies decide who can add custom servers. Source:
[OpenAI: connect and test your plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt).

## Revoking access

- **Stop one app**: remove the connector in Claude ([your connectors](https://claude.ai/customize/connectors/yours) → the connector's menu → **Remove**) or ChatGPT.
  The grant stays recorded in Supabase; this app has no screen to revoke it
  yet.
- **Stop everything for a person at once**: remove their invitation (their
  `profiles` row or its `auth_user_id`). Every MCP request looks the profile
  up, so their tokens stop working on the next request.
- Access tokens last one hour by default. Supabase deletes a client's
  refresh tokens when its grant is revoked.

## Known limits

- Supabase's OAuth 2.1 server is beta. Its behaviour may change.
- Any app can register with dynamic client registration and choose any
  name. The consent screen shows the name and where the browser returns
  (host and full URL); people should approve only an app they set up
  themselves.
- No rate limit on `/api/mcp` beyond Vercel's and Supabase's own. Consider a
  Vercel WAF rate-limit rule for the path.
- Supabase tokens are not bound to this server (no RFC 8707 audience). The
  server accepts any token for this Supabase project that came from an
  OAuth grant (it has a `client_id`) and belongs to an invited person. A
  browser session token is refused.
- No workout logging, swaps or edits through MCP.
- Food numbers logged through MCP are the AI's estimates; the app cannot tell
  them from weighed numbers.
- Local development (no `DATABASE_URL`) has no sign-in, so `/api/mcp` and
  the metadata return 404 there. To try it, run in hosted mode against a
  Supabase project with the OAuth server enabled.
- The server is stateless: no server-to-client stream or notifications. A
  `GET /api/mcp` returns 405.
- Requests over 1 MB are refused with 413; a plan is at most 200 KB.
