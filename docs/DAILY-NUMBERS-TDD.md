# Daily numbers: technical design

Status: implemented on `feat/daily-numbers`; needs migration
`20261212090000_daily_numbers.sql` before deploying. Last updated: 2026-12-11.

## Goal

Let a person keep a few numbers per day next to their training: steps against
a 10,000-step (or other) target, and calories and macros against their own
targets. Food is entered mostly by their AI assistant through the MCP server,
steps mostly by an iPhone Shortcuts automation. The app shows one quiet line
on Today and one compact table per range in the weekly Review. How to use it:
[DAILY-NUMBERS.md](DAILY-NUMBERS.md).

## Non-goals

- A food database, barcode scanning, photo logging or recipes.
- Charts, streaks, badges, reminders or any other gamification.
- Sleep, water, mood, bodyweight or any other health metric.
- A new navigation tab, or changes to History or Program.
- Food entry in the app's UI. Food comes through MCP.
- Monitoring whether the iPhone automation ran.

## Decisions

### 1. New modules, not the training repositories

`src/lib/server/daily-numbers/` holds `validation.ts` (zod schemas and limits
shared by both repositories, the routes and the MCP tools), `sqlite.ts`,
`postgres.ts`, `ingest-token.ts`, `ingest-route.ts` and `runtime.ts` (the
SQLite/PostgreSQL selector, re-exported by `runtime-training-data.ts`). Shared
shapes are in `src/lib/daily-numbers.ts`.

Why: both training repositories are already over 1,100 lines, and nothing here
depends on plans, days or blocks except the plan's time zone.

### 2. Totals are computed, never stored

A day's nutrition is the sum of its `food_entries`, aggregated in SQL when
read. Correcting or deleting an entry therefore changes the total with no
second write to keep in step. Steps are one row per date; a new count replaces
the old one, because every source (the person, the assistant, Health) reports
a day's total, not an increment.

### 3. One read statement on PostgreSQL

`getDailyNumbers` (1–14 days) is one statement: `generate_series` over the
requested dates, left-joined to that profile's steps, its food grouped by date
and its targets. The statement count is the same for 1 or 14 days and for 0 or
many entries; budget 1. `getFoodEntries` is one statement. SQLite uses three
(targets, steps, grouped food). Dates with nothing recorded come back with
nulls so the UI can show gaps.

### 4. The date window applies to writes only

Writes must be dated at most 1 day after and 400 days before the profile's
today (the active plan's time zone, `planToday`). A write without a date uses
that today; the repository resolves it, so the ingest route and MCP tools make
one call. Reads take any range of 1–14 days, because the weekly Review shows a
whole Sunday–Saturday week, which can end up to 6 days ahead. A date outside
the window is `400 DATE_OUT_OF_RANGE` (`DateOutOfRangeError` in `api.ts`).

### 5. Every Postgres row is owned by a profile

All four tables have `user_id` with a foreign key to `profiles(id)`; keys
start with it; every statement filters by it; RLS is enabled with no policies.
Another profile's food entry id is "not found" and nothing changes. The static
SQL guard in `tests/backend/profile-scope.test.ts` now scans
`daily-numbers/postgres.ts` too. Its one exemption is the ingest-token lookup,
which finds the profile by token hash; the guard pins that statement's exact
text.

SQLite has the same tables without `user_id`, as for the training tables;
`daily_targets` and `ingest_tokens` are single rows pinned to `id = 1`.

### 6. The iPhone automation uses a narrow bearer token

`POST /api/ingest/steps` takes `Authorization: Bearer tl_ingest_…`. The token
is 32 random bytes (base64url) behind a recognisable prefix. Only its SHA-256
hash is stored, one per profile; creating a token replaces the previous one.
A presented token is shape-checked (junk never reaches the database), hashed,
looked up by hash, compared with the stored hash using `timingSafeEqual`, and
`last_used_at` is updated.

The route accepts one body shape, `{ date?, steps }`, of at most 4 KB (by
declared length and while streaming), and always writes with source
`automation`. A missing or unknown token gets `401 Unauthorized.` with no
detail. It exists only in hosted mode (404 locally, 503 misconfigured). It
cannot follow the "`requireUser()` first" route shape, so the guard excludes it
by exact path, and `tests/backend/ingest-steps.test.ts` proves the handler
takes the profile only from the token and calls only `setSteps`. An ingest
token is not a Supabase JWT, so `requireUser()` (cookies only) and the MCP
endpoint (JWT verification) refuse it.

Why not an OAuth token or a session: Shortcuts can send a fixed header but
cannot run an OAuth flow, and a long-lived session would grant everything.

### 7. MCP tools wrap one repository call each

Seven tools: `get_daily_numbers` and `get_food_entries` (read-only),
`log_food` (not idempotent), `update_food_entry`, `delete_food_entry`
(destructive), `set_steps` (source `assistant`) and `set_daily_targets`. They
take the verified profile id first, like the existing tools. `log_food` tells
the model to estimate honestly and say so, log one entry per meal or item as
described, never invent meals, and ask about portions; `set_daily_targets`
tells it to confirm targets and not give medical or dietary advice. The
server instructions and the consent screen now say an approved app can record
food, steps and targets.

### 8. UI: one line, one table, one dialog

Today loads `GET /api/daily` for the selected date as its own request, so
`/api/today`'s response and budget are unchanged; if it fails, nothing is
shown. The line appears only with a target or a value for that date and shows
only the parts that have one. Tapping it opens the existing `Modal` with one
numeric field to enter steps by hand. Review shows a "Daily numbers" table
for the selected range, with `—` for gaps and a final targets row, only when
the range has a target or a value. Formatting is in
`src/lib/client/daily-numbers.ts`. See the additions to
[DESIGN-SYSTEM-V2.md](DESIGN-SYSTEM-V2.md).

## Tests

- `tests/fixtures/daily-numbers-scenarios.ts`, run by
  `tests/backend/daily-numbers.test.ts` (SQLite) and
  `tests/postgres/daily-numbers.test.ts`: totals are sums of entries; updating,
  moving and deleting an entry changes totals; steps upsert replaces; targets
  partial update and clearing; gaps as nulls and the 14-day limit; the write
  date window; input validation; ingest token resolves to its profile, a
  replaced token stops working, `last_used_at` moves and only a hash is
  stored.
- `tests/postgres/daily-numbers.test.ts` also: two profiles never see or
  change each other's rows or tokens; the `GET /api/daily` read contract (one
  statement for 1 day with no entries and for 14 days with 70 entries; no
  writes; durable tables unchanged).
- `tests/postgres/daily-numbers-migration.test.ts`: fresh database and one
  with profiles and training rows; RLS on, no policies, foreign keys and check
  constraints.
- `tests/backend/migrations.test.ts`: the SQLite migration on a populated
  database.
- `tests/backend/ingest-steps.test.ts`: no token, wrong token, wrong scheme,
  oversized body (declared and streamed), extra body fields, local 404 and
  misconfigured 503 through the real route, token format and hashing, the
  handler's only calls, and that sessions and MCP refuse an ingest token.
- `tests/backend/daily-routes.test.ts`: the three session routes.
- `tests/backend/mcp-daily-numbers.test.ts`, `mcp-protocol.test.ts` and
  `tests/postgres/mcp.test.ts`: tool arguments, defaults, annotations, error
  mapping, descriptions, a protocol round trip, and per-token isolation.
- `tests/backend/profile-scope.test.ts`: route shape (including the new
  write verbs), the SQL guard over both hosted repositories, and the MCP
  guard for the new tools.
- `tests/client/daily-numbers.test.ts`: the line, the table and steps input.

## Rollout

1. Apply `supabase/migrations/20261212090000_daily_numbers.sql`
   (`pnpm db:migrate:production`). It only adds tables.
2. Deploy.
3. Set targets (through the AI assistant or `POST /api/daily/targets`).
4. For each person who wants the automation, run
   `pnpm profile:ingest-token <email>` and build the Shortcut
   ([DAILY-NUMBERS.md](DAILY-NUMBERS.md)).

Rolling back the code leaves the tables unused and harmless.

## Open questions

- AI-estimated calories and macros are approximate. The app stores what the
  assistant estimated and cannot tell an estimate from a weighed number.
- Steps depend on a Shortcuts automation the app cannot monitor. A missed run
  shows as a gap; there is no alert. Whether Health can be read while the
  phone is locked, and whether "Find Health Samples" double-counts iPhone and
  Watch steps, have not been checked on a device.
- No bodyweight yet; calorie targets are set by the person without it.
- Daily numbers are not in `GET /api/export`.
- A profile with no plan cannot see the Today line or the Review table,
  because both sit inside screens that show "No plan yet" instead.
- No rate limit on `/api/ingest/steps`, and no app screen to see when the
  token was last used or to revoke it.
