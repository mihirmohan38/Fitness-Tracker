# Multi-user profiles: technical design

Status: draft for review.

## Goal

Let several invited people use one hosted deployment, each seeing only their own
program, schedule, and training evidence. This is the prerequisite for hosting on
a public URL, for per-user training plans, and for an MCP server that exposes one
person's data to their own AI client.

## Non-goals

- Changing how a plan is authored or published. Per-user plan editing is a
  separate change that builds on the ownership model here.
- Sharing data between profiles (coach views, groups).
- In-app AI.

## Current state

- No authentication. Every API route is open.
- No table has an owner. `days.date` is globally unique, one program is globally
  `active`, and row ids are derived from the date (`day_2026-09-07`,
  `2026-09-07_upper_a`), so two people training on the same date would collide.
- The hosted app talks to Postgres over a direct pooled connection as a
  privileged role. Row-level security does not apply to that connection.
- The PostgreSQL test suite runs the checked-in migrations on stock
  `postgres:17`, which has no Supabase `auth` schema.

## Decisions

### 1. Profiles are an application table, decoupled from Supabase Auth

```sql
create table public.profiles (
  id uuid primary key,
  email text not null unique,          -- lower-cased
  display_name text,
  auth_user_id uuid unique,            -- Supabase auth.users.id, set on first sign-in
  created_at timestamptz not null default now()
);
```

There is deliberately no foreign key to `auth.users`: migrations must keep
running on stock Postgres in CI. The server resolves a verified Supabase session
to a profile and passes `profile.id` to the repository as `userId`.

### 2. Invite-only: identities and profiles are created only by an operator

A person can use the app only if a `profiles` row with their email exists. An
operator creates it, together with the person's Supabase identity, with
`pnpm profile:invite <email>` (`DIRECT_URL`, `SUPABASE_URL`,
`SUPABASE_SECRET_KEY`). There is no invite UI in this change.

- Supabase self-registration ("Allow new users to sign up") is turned **off**.
  The sign-in form never creates an identity.
- The sign-in form emails a magic link only to an invited address. Every other
  outcome, including a rate limit, shows the same confirmation, so the form
  reveals nothing and cannot be used to send mail to strangers.
- On the first completed sign-in the callback links `auth_user_id` to the
  profile whose email matches the verified identity. An invitation already
  linked to one identity cannot be taken over by another.
- The callback refuses to link, and signs the visitor out, if Supabase reports
  that self-registration is enabled. Without this, someone could pre-register
  an invited email with their own password and keep that password after the
  real person confirms the address. For the same reason `profile:invite`
  replaces the password of an identity that already exists with a random one.
- A verified identity with no invitation is signed out immediately and gets
  `403 NOT_INVITED` from every API route.

Known limits: a revoked or deleted identity keeps working until its access
token expires (Supabase's JWT lifetime, one hour by default), because sessions
are verified by signature rather than by a call to Supabase on every request.
There is no application-level rate limit on the sign-in form; Supabase's own
per-address and project-wide email limits apply.

### 3. Sign-in: email magic link and Google, through Supabase Auth

Sessions live in HTTP-only cookies managed by `@supabase/ssr`. The session is
verified on the server for every API request (`supabase.auth.getUser()`), never
trusted from the cookie payload alone. `src/proxy.ts` refreshes the session and
redirects signed-out page requests to `/login`. The Supabase keys stay
server-only: sign-in is started by server actions, so no Supabase client runs in
the browser.

Resolving the profile costs one indexed lookup (`profiles.auth_user_id`) per
API request, outside the repository query budgets.

### 4. Every table carries `user_id`, and keys become composite

`user_id uuid not null references profiles(id)` is added to `programs`, `days`,
`blocks`, `sets`, `activities`, and `week_adjustments`.

| Table | Old key | New key |
| --- | --- | --- |
| `programs` | `id` | `(user_id, id)` |
| `days` | `id`, unique `date` | `(user_id, id)`, unique `(user_id, date)` |
| `blocks` | `id`, unique `(day_id, block_key)` | `(user_id, id)`, unique `(user_id, day_id, block_key)` |
| `sets` | unique `(block_id, exercise_key, set_number)` | unique `(user_id, block_id, exercise_key, set_number)` |
| `activities` | unique `(block_id, activity_key)` | unique `(user_id, block_id, activity_key)` |
| `week_adjustments` | `(program_id, week_start)` | `(user_id, program_id, week_start)` |

Foreign keys become composite (`(user_id, day_id) → days(user_id, id)` and so
on), so the database itself rejects a row that points at another person's
parent. "One active program" becomes a partial unique index on
`programs(user_id) where active`.

Why composite keys rather than putting the user into the id: existing ids, URLs
(`/workout/2026-09-07_upper_a`), and the virtual-block id format stay exactly as
they are, and no stored row needs its id rewritten. Why denormalise `user_id`
onto child tables: every statement can filter on it directly, the query budgets
in `DATA-ACCESS-CONTRACTS.md` are unaffected, and row-level security policies
can be added later without joins.

### 5. Existing data moves to a "first owner" profile

The migration inserts one profile with a fixed id and the placeholder email
`owner@placeholder.invalid`, and backfills every existing row to it. The
operator then runs `pnpm profile:claim-owner <email>` once to set the real
email, after which that person signs in normally and finds their history.
Nothing is deleted or re-keyed.

### 6. Repository API takes `userId` first

Every function exported from `production-data.ts` gains a leading `userId`
argument, and every SQL statement filters or inserts by it. There is no default
and no ambient user: a call without a user does not compile.

API routes obtain the user through one helper:

```ts
const userId = (await requireUser()).id;   // first statement; throws UnauthenticatedError / NotInvitedError
return NextResponse.json(await getToday(userId, date));
```

`apiError` maps those to `401 UNAUTHENTICATED` and `403 NOT_INVITED`.

### 7. Local SQLite stays single-profile

Local development and the SQLite test suite keep their current schema and have
no sign-in. `requireUser()` returns a fixed local profile, and the runtime
selector drops `userId` before calling the SQLite repository. Multi-user
behaviour is therefore a hosted (PostgreSQL) concern and is tested only in
`tests/postgres`.

Local mode applies only when `DATABASE_URL` is unset **and** the process is not
on a deployment platform (`VERCEL` unset). A deployment without `DATABASE_URL`
returns 503 for everything rather than serving the unauthenticated local mode
on a public URL.

### 8. Lock down the Supabase Data API

Browser sign-in makes the publishable key public. Row-level security is enabled
on every table with no policies, which denies all access through the Data API
(`anon` and `authenticated` roles). The application's direct connection is
unaffected. This reverses the note in the initial migration, which deferred RLS
until a user session existed.

### 9. New profiles start with the published Block 1 program

Superseded: new profiles now start with no plan. See decision 5 of
[PER-USER-PLANS-TDD.md](PER-USER-PLANS-TDD.md).

Until per-user plan authoring exists, `profile:invite` publishes the current
program into the new profile so the app is usable on first sign-in.

Program publication is per profile. `db:publish:production` and generated
publication migrations target the first-owner profile only.

## Tests

`tests/postgres`:

- isolation: two profiles on the same dates; each read (today, block, history,
  weekly report, export, week schedule, program) returns only its own rows;
- cross-profile writes: a set, activity, block mutation, or week adjustment
  aimed at another profile's block id is rejected and changes nothing;
- migration: a pre-change fixture database keeps every row, now owned by the
  first-owner profile, with identical ids;
- existing query-budget and no-write contracts continue to pass unchanged.

`tests/backend`: `requireUser` outcomes (no session, uninvited, invited,
first-sign-in linking, local mode) and the new error mappings. Every route file
is checked to call `requireUser`, in the style of the GET inventory test.

## Rollout

1. Merge; the migration workflow applies the schema change and backfill.
2. Operator claims the owner profile and sets the Supabase Auth and site URL
   environment variables.
3. Deploy. From this point the app requires sign-in.

Steps 1 and 3 must ship together: the new code needs the new columns, and the
old code cannot write rows once `user_id` is `not null`. Expect a short
maintenance window.

## Open questions

- Time zone. "Today" is computed in `America/Chicago` for everyone. A profile
  in another zone needs a per-profile setting; not addressed here.
  (Resolved: the zone now comes from the plan; see
  [PER-USER-PLANS-TDD.md](PER-USER-PLANS-TDD.md).)
- Whether a new profile should start with Block 1 (decision 9) or empty.
  (Resolved: empty; see [PER-USER-PLANS-TDD.md](PER-USER-PLANS-TDD.md).)
