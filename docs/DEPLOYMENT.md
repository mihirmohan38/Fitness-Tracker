# Vercel + Supabase deployment

The app currently stores workouts in a local SQLite file through `better-sqlite3`.
That works locally, but Vercel's filesystem is ephemeral and cannot retain workout
data. Do not deploy the current data layer as production until it is migrated to
Supabase Postgres.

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

The production schema is source controlled at
`supabase/migrations/20260907110000_initial_training_log.sql`. It mirrors the
SQLite tables and constraints (`programs`, `days`, `blocks`, `sets`, and
`activities`) with Postgres types.

For a one-time application, open **Supabase → SQL Editor**, paste that file,
and run it. To apply it from a trusted local terminal instead, set `DIRECT_URL`
in `.env.local` and run:

```bash
pnpm db:migrate:production
```

Use `DIRECT_URL` only for this command. Do not put it in browser code or expose
it as a public Vercel variable. For a team/CI workflow, install the Supabase
CLI, link the project, and run `supabase db push`; it applies the same checked-in
migration history.

## Current application boundary

Local development and tests deliberately remain on SQLite. The application
runtime has not yet been made asynchronous/Postgres-capable: its present
Drizzle API relies on synchronous SQLite calls. Therefore the schema migration
is necessary preparation, but setting `DATABASE_URL` alone will **not** switch
the running Vercel application away from SQLite. A production data-adapter
refactor is still required before it is safe to use this deployment for workout
data.

Authentication and user ownership are likewise not implemented. Do not enable
RLS on these tables until the application supplies a verified Supabase user ID
on every database operation; otherwise the unauthenticated API will fail or
become improperly authorized.
