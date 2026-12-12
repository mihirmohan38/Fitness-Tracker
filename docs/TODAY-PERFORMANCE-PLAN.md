# Today and Supabase Performance Plan

Status: reviewed and ready for staged implementation  
Date: 2026-09-07  
Branch: `main`  
Scope decision: staged optimization first; schema evolution follows only after measurement

## Executive verdict

The 1.1-second Today response is caused primarily by database round trips, not response size, Postgres throughput, or the Supabase transaction pooler.

`getToday()` currently performs a write transaction during every read, then hydrates each block with separate queries for current sets, current activities, previous performance, and each exercise baseline. Those operations appear parallel in TypeScript, but the Postgres client is configured with `max: 1`, so they queue on one connection. The browser also calls `/api/program` separately even though Today already resolves the program.

The implementation should be split into measured commits:

1. Add server timing and query-count instrumentation.
2. Replace per-block and per-exercise queries with three bounded, set-based queries while preserving existing persistence semantics.
3. Return the week-strip data in the Today response and remove the second `/api/program` request from the Today screen.
4. Measure and deploy that query-only change.
5. In a separate commit, make Today read-only and materialize a day only when the user starts, skips, replaces, or logs part of a workout.
6. Reject a first action when the program version displayed in the browser has become stale.

Do not add an RPC layer, normalize the whole prescription, or add speculative indexes in the query-batching commit. The current Supabase connection mode is correct: Vercel serverless traffic uses the transaction pooler on port 6543 with prepared statements disabled. Supabase documents that exact combination for serverless clients. However, Supabase also documents a current stale-socket risk for persistent `postgres.js` clients in frozen serverless functions. After the query-only benchmark, harden the connection lifecycle in its own commit using Vercel Fluid Compute with `pg` and `attachDatabasePool`, or a bounded liveness/recycle fallback if Fluid Compute cannot be used.

## Goals and success criteria

### User outcome

Opening Today should feel immediate. Untouched days should reflect the latest applicable published program. Once a workout is started or evidence is logged, its prescription must remain historically stable.

### Performance budget

Measure cold and warm requests separately from the Vercel region configured in `vercel.json`.

| Path | Warm target | Cold target | Query budget |
| --- | ---: | ---: | ---: |
| `GET /api/today?date=...` | p50 <= 250 ms; p95 <= 400 ms | p95 <= 1,000 ms | <= 3 SQL round trips |
| `GET /api/program` when opened directly | p95 <= 250 ms | p95 <= 750 ms | <= 1 SQL round trip |
| First start/skip/replace on a virtual day | p95 <= 650 ms | p95 <= 1,200 ms | <= 5 SQL round trips, preferably one materialization CTE plus bounded readback |
| Save set/activity on a persisted day | p95 <= 400 ms | p95 <= 1,000 ms | <= 3 SQL round trips |

The Today payload is already small (about 1.7 KB in the supplied trace), so payload compression is not a goal.

## Accepted architecture decisions

### 1. Read-only Today; materialize on first action

An untouched date is a virtual projection. The server derives its block IDs and prescription from the applicable program and merges any prior evidence. No `days` or `blocks` rows are inserted by a GET.

The first mutation sends the program ID/version shown in the browser. The server returns HTTP 409 and asks the client to reload if a different program is now applicable. If the version still matches, one transaction:

1. Resolves and locks the applicable program decision.
2. Calculates the Lower A/B choice.
3. Inserts the day if absent.
4. Inserts that day's planned blocks if absent.
5. Applies the requested mutation.

Existing deterministic IDs (`day_YYYY-MM-DD` and `YYYY-MM-DD_<block-key>`) can support virtual responses and idempotent first writes. They do not encode the program version, so the explicit expected-program field is required to prevent a stale open tab from starting a prescription the user never saw.

Any mutation that changes the completed Lower A/B sequence and any first materialization that chooses a Lower variant must use the same advisory lock. Otherwise an earlier Sunday can complete concurrently with a later Sunday being frozen under the wrong variant.

### 2. Immutable, effective-dated program records

This is the target model, but it is Phase 2 because the latency fix does not depend on it. A new program publication inserts a new program row. It never edits a program referenced by an existing day.

For an untouched date, select the newest active program whose effective date is on or before the requested date. Its weekly schedule continues beyond the nominal duration until a newer program becomes active. On first action, save that program ID on `days.program_id`. Later reads of that materialized day load the saved program, not the newest program.

This creates the desired update behavior:

```text
Untouched future day
  -> next request resolves newest applicable program
  -> program updates appear automatically

Started or logged day
  -> day.program_id remains pinned
  -> historical prescription does not change
```

No manual database refresh is required. A browser tab that is already open must refetch to observe a newly published program; normal navigation, Retry, or page refresh does this. Real-time subscriptions are not justified for this single-user workflow.

### 3. Set-based read model, not one query per object

Use a small number of understandable SQL queries rather than one giant JSON-producing statement.

```text
GET /api/today?date=D
        |
        v
Q1: applicable program + optional persisted day/blocks
        |
        +--> no persisted day: derive virtual blocks in TypeScript
        |
        +--> persisted day: use its pinned program and block state
        |
        v
Q2: all current sets + activities for the day's block IDs
    as tagged UNION ALL rows, never a multiplying join
        |
        v
Q3: latest prior block, its entries, and latest completed set for every
    requested key as tagged UNION ALL rows
        |
        v
Pure assembler -> one TodayResponse including week-strip data
```

Q2 and Q3 should return a stable shape such as `(row_kind, group_key, payload jsonb)`. Each `UNION ALL` arm produces one kind of record, avoiding the set/activity Cartesian multiplication caused by a naive multi-table join. Q3 may use `DISTINCT ON` or a window function partitioned by block/exercise key. Test de-duplication, ordering, empty key arrays, and repeated exercise keys. Do not run one query per prescribed activity.

### 4. Isolate connection transport from query optimization

The current production URL and client settings follow Supabase guidance:

- Shared transaction pooler on port 6543 for serverless traffic.
- `prepare: false`, because transaction mode does not support prepared statements.
- A module/global client reused by warm Vercel instances.
- Vercel functions run in `sin1` (Singapore), next to the Supabase project in `ap-southeast-1`. Keep `vercel.json` `regions` in the database's region: every query and session check is a round trip, so a function in another region adds that distance to each one (sfo1 against Singapore made every read about 1.1 s).

Keep `max: 1` only for the query-batching benchmark so the effect of fewer round trips is measurable. Before declaring the production hardening complete, verify Fluid Compute and move to Vercel's supported `pg` plus `attachDatabasePool` lifecycle. Supabase explicitly warns that persistent `postgres.js` sockets may go stale when a serverless instance freezes. If Fluid Compute cannot be used, add a short liveness timeout, recycle the client on timeout, and retry only connection-establishment failures once. Never retry an ambiguous mutation after it may have reached Postgres.

### 5. One Today resource in the browser

Extend `TodayResponse` with the minimal seven-day schedule data required by `TrainingWeek`. The Today component should issue one data request, not `/api/today` plus `/api/program`.

Keep `/api/program` for the dedicated Program screen. It can be cached separately because published program records are immutable.

## What already exists

- `src/data/block-1.ts` already contains the pure schedule definition and `planForDay()`. Reuse it in Phase 1; do not build a second schedule engine.
- `src/lib/contracts.ts` already defines the API boundary. Extend `TodayResponse` rather than inventing another Today DTO.
- `src/lib/server/runtime-training-data.ts` already preserves the local SQLite/hosted Postgres boundary. Keep it.
- `src/lib/server/production-data.ts` already uses deterministic day/block IDs and idempotent inserts. Reuse those properties for virtual reads and first-action materialization.
- The Postgres schema already has the essential relationships and uniqueness constraints for Phase 1: unique day date, unique `(day_id, block_key)`, unique set key, and unique activity key.
- Existing SQLite backend tests already cover schedule boundaries, Lower A/B alternation, baselines, history filtering, and workout mutations. Preserve these behaviors.
- The GitHub Actions workflow already applies checked-in Supabase migrations when migration files change.

## Review findings

### Architecture

1. **P1, confidence 10/10:** `production-data.ts:130-132` calls `ensureDay()` from `getToday()`, and `ensureDay()` writes the day and every block. Reads therefore mutate persistent state and acquire an advisory lock.
2. **P1, confidence 10/10:** `production-data.ts:116-127` hydrates each block using current-entry queries, previous-block queries, and one baseline query per prescribed activity. This is the measured latency multiplier.
3. **P1, confidence 10/10:** `production-data.ts:57-61` chooses a program with `active=true order by id`, while `getBlock()` loads the active program rather than the program referenced by the day. A future program update can reinterpret historical blocks.
4. **P2, confidence 9/10:** `today.tsx:15-16` fetches Today and Program independently, delaying complete rendering and duplicating program work.
5. **P1 security concern, confidence 10/10:** the production API has no authentication or user ownership boundary. This does not cause the latency and is deferred from the performance patch, but the deployed URL should not be treated as private merely because it is obscure.
6. **P1, confidence 10/10:** `planForDay()` reads the module-global `blockOnePlan`, so loading a historical program row does not actually change schedule derivation. Program pinning requires the loaded plan to be passed into the planner.
7. **P1, confidence 9/10:** a virtual block mutation currently carries no expected program ID. Without an explicit precondition, a stale tab can start a newer prescription than the one it displayed.
8. **P1, confidence 9/10:** the Lower A/B advisory lock covers current materialization but not completion of an earlier Lower block, leaving a cross-date race.

### Code quality

1. **P1, confidence 10/10:** SQLite and Postgres independently implement scheduling, baselines, previous-performance selection, hydration, and mutation behavior. This duplication already allowed semantics to drift and makes parity expensive to prove.
2. **P2, confidence 10/10:** most exported production repository functions are compressed into single lines and use `Record<string, any>`, making query boundaries and error paths difficult to inspect.
3. **P2, confidence 9/10:** `request()` assumes every failure body is JSON. A Vercel gateway timeout returns text/HTML, which produced the observed `Unexpected token 'A'` client error instead of the actual server failure.
4. **P2, confidence 9/10:** write validation calls `getBlock()`, which performs full hydration only to confirm that one exercise/activity is prescribed.
5. **P2, confidence 10/10:** `apiError()` classifies database timeouts and other operational failures as HTTP 400, hiding server failures as bad client input.
6. **P2, confidence 9/10:** `useResource()` aborts old requests but has no generation check; a late fulfillment can still overwrite newer state.

Phase 1 should fix the production read path and error parsing. The shared repository refactor belongs in Phase 2 so structural and behavioral changes do not land in one unmeasurable rewrite.

### Tests

The current backend suite is SQLite-only. It proves product behavior but cannot catch production-only SQL fan-out, transaction-mode incompatibility, or Postgres query regressions. Baseline run on 2026-09-07: 19/19 backend tests passed under Node 24.

```text
CODE PATHS                                         USER FLOWS
[+] resolve Today                                  [+] Open Today
  +-- [TESTED SQLite] valid date                     +-- [TESTED E2E] schedule renders
  +-- [TESTED SQLite] outside program range          +-- [GAP] one request supplies week + day
  +-- [GAP] Postgres virtual untouched day            +-- [GAP] timeout is recoverable
  +-- [GAP] persisted day uses pinned program       [+] First workout action
  +-- [GAP] empty evidence arrays                     +-- [GAP] virtual block materializes atomically
  +-- [GAP] batched/tagged evidence                   +-- [GAP] double submission is idempotent
  +-- [GAP] zero read-side writes                     +-- [GAP] stale version returns 409
                                                      +-- [GAP] cross-date Lower race is stable
[+] parse API response                             [+] Program publication
  +-- [TESTED] JSON success                           +-- [GAP] untouched day sees new version
  +-- [GAP] structured JSON error                     +-- [GAP] started day keeps old version
  +-- [GAP] non-JSON gateway error                    +-- [GAP] fresh migration needs no GET seed
  +-- [GAP] operational error is 5xx                [+] Resource lifecycle
  +-- [TESTED] AbortError ignored                     +-- [GAP] latest request wins
                                                      +-- [GAP] stale socket fails/reconnects promptly

CURRENT COVERAGE OF CHANGED PATHS: 4/21
CRITICAL REGRESSION GAPS: Postgres Today path, tagged evidence mapping,
first-action materialization, program pinning, stale actions, Lower race,
and timeout/error handling.
```

Tests required in the same implementation:

- Unit: an untouched Today read creates zero rows.
- Unit: virtual IDs match the IDs materialized by the first action.
- Unit: first action is idempotent and Lower A/B is stable under duplicate requests.
- Unit: one batched evidence result correctly maps baselines and previous performance to every block.
- Unit: empty prior evidence falls back to the static plan baseline.
- Unit: response parsing preserves a structured API error and converts a non-JSON response into a useful message.
- Unit: only the latest resource generation may update data or error state, even if an older promise settles later.
- Integration against Postgres: Today uses no more than three repository queries and does not issue writes.
- Integration against Postgres: transaction-pooler-compatible SQL runs with prepared statements disabled.
- Integration against Postgres: tagged evidence rows do not duplicate sets/activities and preserve ordering with empty or repeated keys.
- Integration against Postgres: stale expected program version returns 409 without materializing a day.
- Integration against Postgres: completing an earlier Lower block racing with later-Sunday materialization produces the correct frozen variant.
- E2E: Today renders the week strip and daily blocks from one API resource.
- E2E: date navigation aborts the obsolete request without showing an error or erasing the newer result.
- E2E: a 504/non-JSON response displays a retryable message rather than a JSON parser exception.

### Performance

1. **P1, confidence 10/10:** the dominant cost is N+1 round trips serialized through a one-connection client.
2. **P1, confidence 10/10:** read-time insertion, advisory locking, and one insert per block add avoidable work and contention.
3. **P2, confidence 9/10:** the separate Program request adds a second dynamic server/database path to the Today screen.
4. **P2, confidence 8/10:** there is no per-request query-count or phase timing, so database execution, pool wait, and network time cannot be separated in production.
5. **P3, confidence 7/10:** existing indexes are adequate for the current tiny dataset. Add indexes only after `EXPLAIN (ANALYZE, BUFFERS)` and Supabase Query Performance show a real scan/sort problem. The likely future candidate is a history lookup aligned with completed exercise sets, but adding it now would be guesswork.
6. **P1 reliability concern, confidence 9/10:** Supabase's current troubleshooting guidance identifies persistent `postgres.js` clients in frozen serverless functions as a stale-socket/hanging-query risk. Treat connection lifecycle as a separately measured hardening commit, not as an optional future idea.

## Implementation phases

### Phase 0: establish the baseline

1. Add a lightweight request timing collector around the production repository.
2. Record query count, connection/pool wait when available, SQL execution time, assembly time, and total route time.
3. Emit a `Server-Timing` header for `program`, `day-state`, `evidence`, `assemble`, and `total`.
4. Capture at least 20 warm Today requests and 5 cold requests before changing query behavior.
5. Record Supabase `pg_stat_statements` entries for the current Today queries.

Exit gate: the current p50/p95 and query count are written into the pull request or implementation notes.

### Phase 1A: batch the proven hot path

This is the first production change. Preserve the existing day-creation behavior so the latency result is attributable to query consolidation.

1. `src/lib/server/production-data.ts`
   - Replace per-block and per-activity hydration with Q1/Q2/Q3.
   - Give Q2 and Q3 tagged `UNION ALL` result contracts.
   - Split the compressed repository into named program, state, evidence, and assembly functions.
   - Stop calling full `getBlock()` hydration merely to validate one prescribed key.
2. `src/lib/contracts.ts`, `src/components/today.tsx`
   - Add the minimal week-strip payload to `TodayResponse`.
   - Remove the second `/api/program` request from Today.
3. `src/lib/client/api.ts`, `src/lib/server/api.ts`
   - Make resource state latest-request-wins, in addition to aborting obsolete work.
   - Parse non-JSON gateway failures safely.
   - Classify validation/not-found errors as 4xx and database/operational failures as structured 5xx.
4. Tests
   - Add focused SQL-result-shaping tests and API/client error tests.
   - Add a Postgres injection seam rather than relying on the private module-global client.
   - Run Postgres integration tests against a disposable PostgreSQL service through `TEST_DATABASE_URL`; local development and normal product tests remain SQLite.
   - Apply checked-in migrations to the disposable database before each integration suite and reset by schema/database, never by touching production.

Phase 1A exit gates:

- All existing tests pass.
- Today retains existing persistence behavior.
- Today uses at most three SQL round trips for hydration after materialization.
- Tagged result mapping is tested for empty, duplicate-prone, and ordered evidence.
- Warm p95 meets 400 ms, or timing proves the remaining bottleneck.
- Before/after measurements are recorded before Phase 1B starts.

### Phase 1B: make Today read-only and version-safe

Begin only after Phase 1A is measured.

1. Add a deploy-time program publication migration for the current program before removing `ensureProgram()`. A fresh Supabase database must contain a published program without relying on its first GET request.
2. Change schedule derivation to accept the loaded program. `planForDay()` must not read the module-global `blockOnePlan` when resolving a persisted historical program.
3. Make `getToday()` return virtual day/block state when no day exists, with zero writes.
4. Extend block mutations with `expectedProgramId` or `expectedProgramVersion`.
5. Return HTTP 409 without writes when the expected program no longer applies; the client reloads and asks the user to start the updated workout.
6. On a matching first action, materialize the day/blocks and apply the action atomically. Use a set-based insert, not one network statement per block.
7. Use the same Lower A/B lock for both later-day materialization and mutations that change the completed-lower sequence.
8. Load persisted days through `days.program_id`; never reinterpret them through the globally active program.

Phase 1B exit gates:

- Today GET creates zero rows.
- Fresh deployment has a published program before serving traffic.
- Virtual block IDs equal their later persisted IDs.
- A stale action returns 409 and creates no rows.
- Cross-date Lower completion/materialization races are covered.
- First-action transaction and readback meet the five-round-trip budget.
- Untouched days update on refetch; materialized days stay pinned.

History and Weekly Review read-time materialization are not silently included here. Their current behavior is documented as a follow-up and must not be described as read-only until separately changed and tested.

### Phase 1C: harden the serverless connection lifecycle

Keep this as a separate measured commit after 1A so driver effects are not confused with query effects.

1. Confirm Vercel Fluid Compute is enabled for the project.
2. Replace the persistent `postgres.js` client with a small `pg` pool registered through `attachDatabasePool`.
3. Continue using Supabase transaction mode on port 6543 and disable prepared statements/unsupported session assumptions.
4. Add bounded connect/query timeouts and classify failures as retryable server errors.
5. If Fluid Compute cannot be used, retain `postgres.js` only with the Supabase-documented liveness timeout, client recycle, and single safe connection-establishment retry.
6. Never automatically retry a mutation whose commit status is unknown.

Phase 1C exit gates:

- No reproduced stale-socket hang after instance idle/resume testing.
- Pool size remains bounded under concurrent warm requests.
- Cold and warm p95 are no worse than Phase 1A.

### Phase 2: durable program lifecycle and shared domain logic

1. Add the full effective-date schema and publish validation.
2. Generate immutable program publication migrations from one canonical program artifact; fail CI when generated SQL is stale.
3. Extract pure date, schedule, Lower A/B, and response-assembly logic into one domain module shared by SQLite and Postgres.
4. Run one repository contract suite against both SQLite and disposable Postgres.
5. Make History and Weekly Review read-only projections rather than materializing untouched days.
6. Decide whether a resolved daily prescription snapshot is required. Add it only if program JSON or planner code may be edited in place; immutable program rows plus pinned `program_id` are otherwise sufficient.

## Schema review

Phase 1A requires no migration. Phase 1B requires a publication migration that inserts the current immutable program before runtime seeding is removed. The existing day/block uniqueness constraints support idempotent first-action materialization.

Phase 2 should evaluate this minimal evolution:

```text
programs
  id                 text primary key
  version            text unique not null
  effective_from     date not null
  effective_until    date null
  published_at       timestamptz not null
  plan_json           jsonb not null

days
  id                 text primary key
  date               date unique not null
  program_id         text not null -> programs.id
  materialized_at    timestamptz not null
```

Prefer an explicit effective window over the current `active` boolean. Validate non-overlapping published windows in the publish command or transaction. Do not normalize prescribed exercises into separate tables unless the product needs database-side editing or cross-program analytics.

Existing `blocks`, `sets`, and `activities` are correctly normalized for workout evidence. Add status/value checks and `updated_at` only when the write/concurrency requirements are defined. Do not add user IDs or RLS as a performance change; authentication is a separate security project.

## Cache and freshness policy

- Do not cache Today responses across users or dates.
- Cache immutable program documents by program ID/version in the server process or with a tagged Next.js cache only after Phase 2 establishes a real publish invalidation path.
- If a publish endpoint is later added, invalidate the program tag on publication. Next.js recommends tag-based invalidation for precise refreshes.
- The dedicated Program page may use a longer cache because its content changes only when a new program is published.
- Do not use browser polling or Supabase Realtime for program changes. A normal request is sufficient for the present workflow.

## Failure modes

| Failure | Prevention/handling | Test | User experience |
| --- | --- | --- | --- |
| Two first actions race | Unique constraints plus one idempotent transaction | Concurrent integration test | One successful state, no duplicate day or block |
| Program changes between read and start | Resolve/pin applicable program inside first-action transaction | Program-boundary integration test | Workout starts with one internally consistent version |
| Open tab holds a stale program | Compare mutation's expected program with the current applicable program and return 409 | Stale-action integration/E2E test | User sees that the plan changed and reloads before starting |
| Lower A/B changes after a future preview | Do not persist preview; freeze the choice on first action | Unit and integration tests | Untouched Sunday may update; started Sunday never changes |
| Earlier Lower completion races with later Sunday | Use the same advisory lock on both operations | Concurrent Postgres integration test | Later Sunday freezes the correct variant |
| No prior set/activity exists | Empty batched evidence maps to static/missing baseline | Unit test | Normal first-workout guidance |
| Supabase times out | Route returns structured 5xx; client tolerates non-JSON gateway body | API and E2E tests | Clear retry action, not a JSON parser message |
| Frozen Vercel instance resumes a stale socket | Fluid-managed pool or bounded liveness/recycle fallback | Idle/resume integration test | Fast retryable failure instead of a multi-minute hang |
| User changes date rapidly | Abort obsolete request and ignore its result | E2E test | Latest selected date remains visible |
| A Postgres query regresses | Query-count assertion, `Server-Timing`, `pg_stat_statements` check | Integration/performance test | Detected before deployment or visible in timing telemetry |
| Cached program becomes stale | Immutable version key and explicit invalidation on publish | Cache unit/integration test in Phase 2 | Next request shows published version |

No planned failure mode is allowed to be both silent and untested.

## Parallel implementation strategy

When development begins, use sub-agents with strict ownership boundaries. Do not let two agents edit `production-data.ts` concurrently.

| Lane | Work | Modules | Depends on |
| --- | --- | --- | --- |
| A | Phase 1A production batching and query instrumentation | `src/lib/server/` | Phase 0 baseline |
| B | Single-resource Today plus client/server error handling | `src/components/`, `src/lib/client/`, API helper, contracts | Response shape owned by orchestrator |
| C | Disposable Postgres harness and test skeletons | `tests/backend/`, CI | Injection seam owned by Lane A |
| D | Phase 1A benchmark and query-plan evidence | deployment and observability | A + B + C merged |
| E | Phase 1B program publication, virtual reads, version precondition, Lower locking | migrations, planner, production repository | D accepted |
| F | Phase 1C Fluid-managed connection lifecycle | database client and deployment config | D accepted; may run beside E after ownership split |
| G | Final regression, idle/resume, and production canary | tests and deployment | E + F merged |

Execution:

```text
Orchestrator freezes contracts + injection seam
              |
              +--> Lane A: query batching
              +--> Lane B: client/UI
              +--> Lane C: test harness skeleton
                          |
                          v
                 integrate + Lane D benchmark
                          |
              +-----------+-----------+
              |                       |
              v                       v
      Lane E: virtual/version   Lane F: connection lifecycle
              |                       |
              +-----------+-----------+
                          v
                 Lane G: verify + canary
```

Lane C may build fixtures while A and B run, but final assertions wait for their interfaces. The orchestrator owns `src/lib/contracts.ts` or assigns it to exactly one lane. Lanes E and F can run concurrently only after the Postgres client boundary is extracted; otherwise both would touch `production-data.ts` and must run sequentially.

## Implementation Tasks

- [ ] **T1 (P1, human: ~2h / Codex team: ~20min)** — Observability — establish Today timing and query-count baseline.
  - Surfaced by: Performance finding 4.
  - Files: production repository, Today route, implementation notes.
  - Verify: 20 warm and 5 cold samples; Server-Timing phases visible.
- [ ] **T2 (P1, human: ~1 day / Codex team: ~45min)** — SQL — batch current state, prior performance, and baselines into at most three round trips without changing persistence semantics.
  - Surfaced by: Performance finding 1.
  - Files: production repository and Postgres integration tests.
  - Verify: tagged result mapping, query-count assertion, and `EXPLAIN (ANALYZE, BUFFERS)`.
- [ ] **T3 (P1, human: ~4h / Codex team: ~25min)** — API/UI — include week data in Today and remove the extra Program request.
  - Surfaced by: Architecture finding 4.
  - Files: contracts, Today component, client/E2E tests.
  - Verify: one Today data request renders both the week strip and blocks.
- [ ] **T4 (P1, human: ~3h / Codex team: ~20min)** — Error handling — classify server failures, tolerate non-JSON gateway bodies, and make resource state latest-request-wins.
  - Surfaced by: Code-quality findings 3, 5, and 6.
  - Files: server API helper, client API helper, and tests.
  - Verify: DB timeout returns structured 5xx; 504 text becomes retryable; late/aborted request cannot overwrite current data.
- [ ] **T5 (P1, human: ~1 day / Codex team: ~45min)** — Verification — add a disposable Postgres test harness and production repository injection seam.
  - Surfaced by: Test review critical gaps.
  - Files: backend integration tests, production repository seam, package scripts, and CI test workflow.
  - Verify: migrations and production tests pass through `TEST_DATABASE_URL` without production credentials.
- [ ] **T6 (P1, human: ~2h / Codex team: ~20min)** — Performance — deploy Phase 1A alone and record before/after Supabase evidence.
  - Surfaced by: Performance findings 1 and 4.
  - Files: test/benchmark evidence and this document.
  - Verify: warm p95 <= 400 ms or an evidenced follow-up is filed.
- [ ] **T7 (P1, human: ~4h / Codex team: ~30min)** — Program bootstrap — publish the current program before traffic and make the planner consume the loaded program.
  - Surfaced by: Architecture findings 3 and 6 plus outside-voice P0 seed gap.
  - Files: publication migration, planner, production repository, and integration tests.
  - Verify: fresh migrated Postgres serves Program without any runtime seed write; historical program input changes derived schedule.
- [ ] **T8 (P1, human: ~1 day / Codex team: ~60min)** — Repository — implement virtual Today, atomic first action, stale-version rejection, and shared Lower locking.
  - Surfaced by: Architecture findings 1, 7, and 8.
  - Files: contracts, production repository, Today client, and integration/E2E tests.
  - Verify: GET writes zero rows; stale action returns 409; races create one correctly versioned day.
- [ ] **T9 (P1, human: ~1 day / Codex team: ~45min)** — Connection lifecycle — move to a Fluid-managed pool or implement the documented liveness/recycle fallback.
  - Surfaced by: Performance finding 6.
  - Files: database client, dependencies, deployment configuration, and idle/resume tests.
  - Verify: no stale-socket hang after instance suspension; cold/warm p95 does not regress.
- [ ] **T10 (P3, human: ~2 days / Codex team: ~90min)** — Program lifecycle — add full effective-date validation and shared repository contracts.
  - Surfaced by: Architecture finding 3 and code-quality finding 1.
  - Files: schema migration, generated publisher, shared planner, both repositories, contract tests.
  - Verify: overlapping windows rejected; untouched future day advances; materialized day remains pinned.
- [ ] **T11 (P1 security follow-up, human: ~2-4 days / Codex team: ~2h)** — Access control — add authentication, ownership, and RLS before treating production data as private.
  - Surfaced by: Architecture finding 5.
  - Files: auth boundary, schema migration, repositories, API/E2E tests.
  - Verify: unauthenticated access rejected; one user cannot access another user's data.

## NOT in scope for Phase 1

- Full program-schema migration: valuable, but not required to remove the measured query fan-out.
- Authentication and RLS: urgent before broader use, but a separate security change with a different failure surface.
- Changing connection transport inside the query-batching commit: lifecycle hardening is required, but it lands as a separate measured commit.
- Supabase Data API or database RPC functions: they would introduce a second data-access style without solving a problem that bounded SQL cannot solve.
- Fully normalized prescription tables: unnecessary until the product needs database-side program editing or analytics.
- Realtime subscriptions: no current requirement for live multi-user updates.
- Speculative indexes: current tables are tiny; use `EXPLAIN` and Query Performance before adding write overhead.
- Refactoring every SQLite query: Phase 1 preserves local development and product-test behavior; shared domain extraction follows after the production path is stable.
- Making History and Weekly Review read-only: their existing materialization is documented and deferred to the shared-domain phase so the Today patch remains measurable.

## Source guidance

- [Supabase: connect to Postgres](https://supabase.com/docs/guides/database/connecting-to-postgres) documents transaction mode on port 6543 for serverless clients and the prepared-statement restriction.
- [Vercel: connection pooling with Fluid Compute](https://vercel.com/kb/guide/connection-pooling-with-functions) recommends global pooling and `attachDatabasePool` for supported clients when lifecycle management is needed.
- [Supabase: troubleshooting hanging serverless queries](https://supabase.com/docs/guides/troubleshooting/troubleshooting-connect_timeout-or-hanging-queries-in-vercel-serverless-functions-775f92) documents stale persistent sockets and recommends the Data API, a liveness/recycle guard, or Fluid Compute pool lifecycle management.
- [Supabase: query optimization](https://supabase.com/docs/guides/database/query-optimization) recommends measuring query plans and aligning indexes with real filter/join/order patterns.
- [Supabase: pg_stat_statements](https://supabase.com/docs/guides/database/extensions/pg_stat_statements) provides normalized production query timing and call counts.
- [Next.js: caching and revalidation](https://nextjs.org/docs/app/getting-started/revalidating) recommends tagged, on-demand invalidation for data that changes through a publish event.

## Completion summary

- Step 0: scope reduced to independently measurable Phase 1A, 1B, and 1C commits, with full schema evolution retained as Phase 2.
- Architecture review: 8 issues found; recommended directions accepted.
- Code-quality review: 6 issues found; production-path and error-boundary fixes included, shared-domain refactor staged.
- Test review: coverage diagram produced; 17 gaps identified, including 7 critical regression gaps.
- Performance review: 6 issues found; query fan-out is the primary verified cause and stale serverless sockets are a separate reliability risk.
- NOT in scope: written.
- What already exists: written.
- TODO candidates: T10 full program lifecycle and T11 access control retained as explicit follow-ups.
- Failure modes: 11 mapped; 0 accepted silent gaps.
- Parallelization: 7 lanes; 3 initial lanes and 2 post-benchmark lanes can run in parallel with explicit file ownership.
- Lake score: complete behavior and failure coverage selected for every accepted Phase 1 recommendation.

## GSTACK REVIEW REPORT

| Review | Trigger | Why | Runs | Status | Findings |
| --- | --- | --- | ---: | --- | --- |
| CEO Review | `/plan-ceo-review` | Scope and strategy | 0 | Not run | Optional; no product-direction change |
| Codex Review | `/codex review` | Independent second opinion | 1 | Issues folded | 11 findings challenged sequencing, version safety, concurrency, testing, and error handling |
| Eng Review | `/plan-eng-review` | Architecture and tests | 1 | Clear | 37 findings/gaps and 0 accepted silent gaps |
| Design Review | `/plan-design-review` | UI/UX gaps | 0 | Not required | Existing UI contract changes are narrow |
| DX Review | `/plan-devex-review` | Developer experience | 0 | Not required | No public developer workflow |

**CROSS-MODEL:** Both reviews agree that serialized query fan-out is the immediate latency cause. The independent review successfully split batching from virtual-day semantics and added stale-version, Lower-race, seed, Postgres-harness, 5xx, and latest-request requirements.

**VERDICT:** ENG + OUTSIDE VOICE CLEARED. The plan is ready to implement in measured stages.

NO UNRESOLVED DECISIONS
