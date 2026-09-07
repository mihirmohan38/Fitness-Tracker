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

## Required migration before launch

1. Replace the SQLite Drizzle dialect/schema/client with PostgreSQL equivalents.
2. Add Supabase clients and row-level security so workouts are private to the
   authenticated user.
3. Apply the generated Postgres migration through `DIRECT_URL`.
4. Remove `better-sqlite3` and `TRAINING_LOG_DB_PATH` once the migration is
   verified.
5. In Vercel, import this repository, set the project root to `training-log`,
   add the environment variables, and deploy.

The app currently has no authentication or user ownership column. Publishing it
before step 2 would make the API unauthenticated, which is not appropriate for
personal health data.
