# PostgreSQL integration tests

These tests run separately from the fast SQLite backend suite. They create a
temporary database, apply every SQL file in `supabase/migrations` in filename
order, run the assertions with prepared statements disabled, and then drop only
that temporary database.

The suite also exercises the real production Today repository with injected SQL.
It verifies that the set-based hydration stage uses exactly the three intended
queries (`week-block-state`, `current-evidence`, and `prior-evidence`) while
preserving current entries, previous performance, baseline ordering, and the
seven-day schedule payload.

GitHub Actions supplies PostgreSQL automatically and does not need Supabase or
repository secrets.

To run locally, point `TEST_DATABASE_URL` at a PostgreSQL database whose user may
create and drop databases:

```sh
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres pnpm test:postgres
```

The configured database is used only to create the isolated database. The tests
never apply migrations to it and never use `DATABASE_URL`, so a production
Supabase database cannot be selected accidentally through the app configuration.
