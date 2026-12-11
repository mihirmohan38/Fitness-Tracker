# Vercel + Supabase deployment

The app keeps local development and tests on a SQLite file through `better-sqlite3`.
A hosted runtime with `DATABASE_URL` uses Supabase Postgres as its durable store and
never writes a SQLite file under Vercel's ephemeral filesystem. Apply the checked-in
Supabase migration before deploying.

## Environment variables

Copy `.env.example` to `.env.local` for local development, then add the same
values in **Vercel → Project → Settings → Environment Variables** for Production,
Preview, and Development as appropriate.

| Variable | Where it is used | Visibility |
| --- | --- | --- |
| `SUPABASE_URL` | Server-side Supabase client | Server-only |
| `SUPABASE_PUBLISHABLE_KEY` | Server-side Supabase client | Server-only |
| `SUPABASE_SECRET_KEY` | Trusted server-only Supabase operations | Secret |
| `DATABASE_URL` | Production application connection through the Supabase pooler | Secret |
| `DIRECT_URL` | Drizzle schema migrations, using direct Postgres | Secret |
| `SITE_URL` | Public origin used in sign-in links | Server-only |

Use the **Connect** panel of the Supabase project to obtain the two database URLs.
Do not commit the database password or any API key to Git. Keep the secret key
server-only. The current deployment intentionally keeps all Supabase variables
server-only; a later browser-side Supabase client would require public values.

## Applying the Supabase schema

The production schema is source controlled as ordered SQL files under
`supabase/migrations/`. It mirrors the SQLite tables and constraints and uses
append-only migrations for later schema changes.

For a one-time application, open **Supabase → SQL Editor**, paste that file,
and run it. To apply it from a trusted local terminal instead, set `DIRECT_URL`
in `.env.local` and run:

```bash
pnpm db:migrate:production
```

Schema migration and program publication are separate operations. After the
schema is current, publish the canonical immutable program version atomically:

```bash
pnpm db:publish:production
```

Publication inserts a new program id, verifies that an existing row with that
id has not been changed, deactivates older versions, and activates the new
version in one transaction. It never rewrites a published prescription.

Use `DIRECT_URL` only for this command. Do not put it in browser code or expose
it as a public Vercel variable. For a team/CI workflow, install the Supabase
CLI, link the project, and run `supabase db push`; it applies the same checked-in
migration history.

## Current application boundary

Local development and tests deliberately remain on SQLite. The production adapter
is selected only when `DATABASE_URL` is configured, so hosted API requests use
Supabase Postgres while local behaviour remains unchanged.

## Sign-in and profiles

Hosted deployments require sign-in and are invite-only. Each person sees only
their own data. Local development has no sign-in. Design:
[MULTI-USER-TDD.md](MULTI-USER-TDD.md).

### Supabase setup (once)

In the Supabase dashboard, under Authentication:

1. **URL Configuration**: set the Site URL to your `SITE_URL` and add
   `<SITE_URL>/auth/callback` to the redirect URLs.
2. **Sign In / Providers**: turn off "Allow new users to sign up". Sign-in is
   refused while it is on.
3. **Google** (optional): enable it with a Google Cloud OAuth client whose
   redirect URI is the callback URL Supabase shows.

Set `DATABASE_URL` in every deployed Vercel environment. A deployment without
it returns 503.

### Managing people

Run from a terminal with `DIRECT_URL`, `SUPABASE_URL` and `SUPABASE_SECRET_KEY`
set:

```bash
# Once, on a database that had data before profiles: name its owner.
pnpm profile:claim-owner owner@example.com

# Invite someone. They can then sign in with this email.
pnpm profile:invite person@example.com "Display Name"

# Save a plan for them and make it active (needs only DIRECT_URL).
pnpm profile:publish-plan person@example.com path/to/plan.json
pnpm profile:publish-plan person@example.com --block-1

# Create (or replace) the token their iPhone steps automation uses (needs only DIRECT_URL).
# Printed once; only its hash is stored.
pnpm profile:ingest-token person@example.com
```

Claim the owner before inviting the owner's email.

An invited profile starts with no plan; the app shows "No plan yet" until one
is saved. `--block-1` saves the built-in Block 1; unlike a plan file, it does
not move untouched future days already stored under another plan (for example
by a week swap), so those days keep showing that plan. A person can also save their
own plan with `POST /api/program`. Plan format:
[PLAN-FORMAT.md](PLAN-FORMAT.md).

Supabase's built-in email sender allows only a few messages per hour; set up
custom SMTP before inviting many people.

## MCP server

The app serves a remote MCP server at `<SITE_URL>/api/mcp` for people to
connect their own Claude or ChatGPT. It needs Supabase Auth's OAuth 2.1 server
(Authentication → OAuth Server: enable, authorization path `/oauth/consent`,
dynamic client registration on) and no new environment variables. Until that
is enabled, `/api/mcp` answers 401. Setup, checks and limits:
[MCP.md](MCP.md).

## Daily numbers

Steps, food and targets need migration
`supabase/migrations/20261212090000_daily_numbers.sql` (`pnpm
db:migrate:production`) before the code that uses them is deployed. The
iPhone automation posts to `<SITE_URL>/api/ingest/steps` with a per-person
token from `pnpm profile:ingest-token <email>`; no new environment variables.
Setup and the Shortcut: [DAILY-NUMBERS.md](DAILY-NUMBERS.md).
