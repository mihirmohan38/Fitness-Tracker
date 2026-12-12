# Data-access contracts

These contracts keep hosted reads predictable on Vercel and Supabase. They are
architecture constraints, not benchmark aspirations.

## Read invariants

Every API GET and repository read method is read-only. It must not seed the
program, create a day, reconcile blocks, or update bookkeeping. Seed immutable
data in a migration and materialize workout state only from an explicit user
mutation.

The number of PostgreSQL statements used by a read must not grow with the
number of returned days, blocks, sets, activities, or prescribed exercises.
Fetch collections in bounded, set-based queries and assemble the response in
memory. A database-backed helper must never be called per item from a
collection loop, `map`, or mapped `Promise.all`: concurrent N+1 queries are
still fan-out. A fixed, small set of independent queries may run concurrently.

Query budgets count application SQL statements and exclude transaction-control
messages. Tests load fixtures before measurement. Each enforced read contract
also checks that:

- the query count stays within its ceiling;
- a small fixture and the maximum supported fixture use the same query count;
- no `INSERT`, `UPDATE`, `DELETE`, `MERGE`, or `TRUNCATE` is issued; and
- durable tables are byte-for-byte unchanged after the read.

## GET registry and budgets

| GET route | Repository read | Contract | Warm query ceiling | Cardinality check |
| --- | --- | --- | ---: | --- |
| `/api/program` | Program | Enforced | 1 | Fixed resource |
| `/api/week-adjustments` | Week Schedule | Enforced | 3 | Empty vs populated week |
| `/api/history` list | History list | Enforced | 4 | 1 vs 20 returned days |
| `/api/history` detail | History detail | Enforced | 4 | Sparse vs dense day evidence |
| `/api/reports/weekly` | Weekly Review | Enforced | 4 | 1 vs 14 requested days |
| `/api/export` | Full export | Enforced | 7 | 1 vs 20 stored days |
| `/api/today` | Today | Enforced | 3 | Virtual vs materialized day |
| `/api/blocks/[id]` | Block detail | Enforced | 3 | Sparse vs dense history and exercise library |
| `/api/daily` | Daily numbers | Enforced | 1 | 1 day with no entries vs 14 days with 70 entries |

A queue plan's next-up workout comes from the same set-based completion rows
as rotations (`$.queue[*].key` beside `$.rotations[*].variants[*].key`), so
Today on a queue plan is the same three statements as on a weekly plan;
`tests/postgres/queue-plan.test.ts` checks the count, cardinality and that
nothing is written.

Program, Week Schedule, and Block Detail have executable total-query and
no-write contracts in `tests/postgres/workout-execution.test.ts`. Block Detail
loads context, current evidence, and all exercise memory in three statements.
Runtime reads no longer seed programs; initialize and publish them explicitly.
Daily Numbers (`getDailyNumbers` in `src/lib/server/daily-numbers/postgres.ts`)
is one statement that joins the requested dates to steps, food summed by date
and targets; its contract is in `tests/postgres/daily-numbers.test.ts`.
`getFoodEntries` (MCP only) is also one statement.
These hosted contracts require an isolated `TEST_DATABASE_URL`; a skipped
PostgreSQL suite does not validate hosted behavior.

For a profile with no saved plan, reads that need the active plan return
`404 NO_PROGRAM`. That is an expected state, not a failure.

### Page-render read

The Today, Program, and Review pages call the repository read `getPlanTimeZone`
once per server render, through `requestTimeZone()`, to get the active plan's
time zone (Chicago when there is no plan). The browser then takes today's date
from its own clock in that zone (`todayIn` in `src/lib/client/format.ts`).
Today opened with `?date=` skips the read. It is not a GET route, so it is not
in the registry. It must stay one read-only statement filtered by `user_id`.
`tests/postgres/custom-plan.test.ts` checks the statement count; it does not
yet check for writes.

### MCP tools

`/api/mcp` exports only POST, so it is not in the GET registry. Each MCP tool
calls the same repository function as its API counterpart (`getToday`,
`getWeekSchedule`, `getHistory`, `getWeeklyReport`, `getProgram`,
`publishProgram`, `getDailyNumbers`, `getFoodEntries` and the daily-numbers
writes), so the budgets above apply per call; no tool has SQL of its own.
`get_today`, `get_week_schedule`, `get_daily_numbers` and `get_food_entries`
add the one-statement `getTodayDate` read when no date is given. `get_history` returns at most 50
days. Each MCP request also makes one profile lookup
(`profiles.auth_user_id`), as `requireUser()` does for API requests.
`tests/backend/profile-scope.test.ts` checks which functions each tool calls.

## Write budgets

The saves a workout makes have PostgreSQL statement budgets in
`tests/postgres/write-budget.test.ts`, counted as round trips with `begin`
included:

| Save | Budget | Must not grow with |
|---|---:|---|
| Start a workout (`POST /api/blocks/[id]`, `start`) | 17 | blocks on the day |
| Record a new set (`POST /api/sets`) | 3 | sets already recorded |
| Edit a set (`POST /api/sets` with `id`) | 5 | |
| Finish a workout (`POST /api/blocks/[id]`, `complete`) | 6 | sets recorded |

Finishing includes the three-query Today read the response returns. The
workout screen hands that response to Today, so Today does not read it again.
Store or delete a day's blocks with one statement for the whole set, never one
per block. A change that needs more statements raises the budget in the test
on purpose.

## Required test coverage

`tests/backend/read-route-inventory.test.ts` discovers GET route files and
fails when a route is not registered. A new GET must be registered as
`enforced` and receive a PostgreSQL budget, cardinality, and no-write contract
in the same change. Do not add new open debt without an explicit review.

SQLite tests remain useful for response and scheduling behavior, but they do
not exercise hosted PostgreSQL round trips, connection behavior, or SQL writes.
Run `pnpm test:postgres` for every server or persistence change.
