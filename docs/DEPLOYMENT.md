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

Authentication and user ownership are likewise not implemented. Do not enable
RLS on these tables until the application supplies a verified Supabase user ID
on every database operation; otherwise the unauthenticated API will fail or
become improperly authorized.
