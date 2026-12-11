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

A hosted deployment (one with `DATABASE_URL`) requires sign-in. Each person has
a profile and sees only their own program and training evidence. The design is
in [MULTI-USER-TDD.md](MULTI-USER-TDD.md).

One-time Supabase Auth setup, in the dashboard:

1. **Authentication → URL Configuration**: set the Site URL to `SITE_URL` and add
   `<SITE_URL>/auth/callback` to the redirect allow list. Add
   `http://localhost:3000/auth/callback` if you test hosted mode locally.
2. **Authentication → Providers → Google** (optional): enable it with an OAuth
   client from Google Cloud whose authorised redirect URI is the callback URL
   Supabase shows on that screen.
3. **Authentication → Sign In / Providers**: turn **off** "Allow new users to
   sign up" and leave anonymous sign-ins off. Identities are created only by
   `pnpm profile:invite`. The app refuses to complete a first sign-in while
   self-registration is on.

Supabase's built-in email sender is rate-limited to a few messages per hour.
Configure custom SMTP before inviting more than a handful of people.

Profiles are managed from a trusted terminal with `DIRECT_URL`, `SUPABASE_URL`
and `SUPABASE_SECRET_KEY` set:

```bash
# Once, after the multi-user migration: give the pre-existing data its owner.
pnpm profile:claim-owner owner@example.com

# Invite a person. They get the current program and can sign in with this email.
pnpm profile:invite person@example.com "Display Name"
```

Claim the owner profile before inviting the owner's email. Inviting first
creates a second, empty profile for that address and the claim is then refused.

`DATABASE_URL` must be set in every Vercel environment that is deployed,
including Preview. A deployment without it returns 503 for every request.

Row-level security is enabled on every table with no policies, which closes the
Supabase Data API. The application is unaffected because it connects directly
to Postgres. Do not add permissive policies without also reviewing
`src/lib/server/production-data.ts`, where every statement is scoped by
`user_id`.

Local development has no sign-in: SQLite holds a single implicit profile.
