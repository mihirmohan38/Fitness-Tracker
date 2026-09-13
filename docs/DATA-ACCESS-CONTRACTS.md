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
| `/api/program` | Program | Open known debt | Observed: 1 warm | Fixed resource |
| `/api/week-adjustments` | Week Schedule | Open known debt | Observed: 3 warm | Empty vs populated week |
| `/api/history` list | History list | Enforced | 4 | 1 vs 20 returned days |
| `/api/history` detail | History detail | Enforced | 4 | Sparse vs dense day evidence |
| `/api/reports/weekly` | Weekly Review | Enforced | 4 | 1 vs 14 requested days |
| `/api/export` | Full export | Enforced | 7 | 1 vs 20 stored days |
| `/api/today` | Today | Enforced | 3 | Virtual vs materialized day |
| `/api/blocks/[id]` | Block detail | Open known debt | Target: 3 | Currently about 6 warm queries |

Program and Week Schedule have bounded measured counts, but remain open because
the active-plan path can seed at runtime and they do not yet have executable
total-query and no-write contracts. Block Detail also exceeds its target count.
These open entries are recorded debt, not exemptions from the no-write invariant
or permission to regress further. Close them by adding passing PostgreSQL budget
and no-write tests, then change their inventory status to `enforced`.

## Required test coverage

`tests/backend/read-route-inventory.test.ts` discovers GET route files and
fails when a route is not registered. A new GET must be registered as
`enforced` and receive a PostgreSQL budget, cardinality, and no-write contract
in the same change. Do not add new open debt without an explicit review.

SQLite tests remain useful for response and scheduling behavior, but they do
not exercise hosted PostgreSQL round trips, connection behavior, or SQL writes.
Run `pnpm test:postgres` for every server or persistence change.
