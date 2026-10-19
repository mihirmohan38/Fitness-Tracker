# Week adjustment implementation plan

Status: approved scope synthesized for implementation; no implementation is included in this document.

Baseline inspected: `df678c8` on `main` (direct Postgres queries and the Postgres date-normalization fix included). Related product rules remain in [UX-SPEC.md](UX-SPEC.md), [UX-ACCEPTANCE.md](UX-ACCEPTANCE.md), and [PROGRAM-BLOCK-1.md](PROGRAM-BLOCK-1.md). This plan adds a scheduling override, not a new training program.

## 1. Goal and limits

Let Mihir exchange two untouched, future training bundles within one Sunday–Saturday week, with an exact preview of what moves and what stays. Starting or recording training must remain the primary Today interaction. Logged evidence must never be moved, relabeled, replaced, or deleted by an adjustment.

The only operation is **swap**. No empty slots, stacking, cascading, cross-week moves, drag-and-drop, recurring changes, coaching, automatic progression, workout editing, new authentication, offline/sync machinery, or notifications. Program continues to show the original six-week template, while the active weekly schedule repeats after that nominal duration until a newer program is published. Existing load controls, set comments, rest timing, and flexibility lifecycle behavior are unchanged.

This is a bounded addition to the existing direct SQLite and Postgres repositories. Do not reintroduce a database snapshot adapter or create a generic scheduling engine.

## 2. Concrete before → after

Example: on Monday, September 7, exchange Wednesday, September 9 and Thursday, September 10.

| Date | Before | After |
| --- | --- | --- |
| Wed, Sep 9 | Recovery; optional walk; knee check-in from Tuesday; flexibility | Upper B; handstand; knee check-in from Tuesday; flexibility |
| Thu, Sep 10 | Upper B; handstand; flexibility | Recovery; optional walk; flexibility |

Upper B's warm-up moves inside Upper B. Its handstand block moves with it, retaining its required status. The walk remains optional. No exercise, set prescription, or required/optional flag changes. The two flexibility blocks keep their own dates and identities. The next-morning knee observation stays Wednesday, the day after Tuesday speed.

## 3. Explicit movement policy

Add one small exported Block 1 movement-policy constant beside the canonical plan in `src/data/block-1.ts`. Both repositories and the shared resolver consume it; do not infer membership from a block's category, display name, or what is currently visible in Today. Do not rewrite the stored program template to record adjustments.

| Origin day | Movable bundle keys | Date-bound or fixed keys |
| --- | --- | --- |
| Sunday | Exactly one concrete `lower_a` or `lower_b` | `flexibility` |
| Monday | `upper_a`, `handstand_five` | `flexibility` |
| Tuesday | None; entire day is unavailable for swapping | `speed_intervals`, `muscle_up_microdose`, `handstand_five`, `knee_checkins`, `flexibility` |
| Wednesday | `recovery`, `walk` | `knee_checkin_from_tuesday`, `flexibility` |
| Thursday | `upper_b`, `handstand_five` | `flexibility` |
| Friday | `easy_run`, `optional_muscle_up`, `optional_handstand` | `flexibility` |
| Saturday | None; fixed classes | `boxing_class`, `handstand_session`, `flexibility` |

Tuesday's restriction is a deliberate v1 simplification protecting the linked Wednesday observation. Saturday's classes are fixed events. All seven flexibility blocks and Wednesday's knee check are date-bound. Once a bundle is moved, subsequent swaps move that **current bundle**, including its original membership, not whatever the destination weekday normally contains.

## 4. Today and sheet design

### Working surface

Keep the existing visual language: off-white background, navy text, blue primary action, thin dividers, no new decorative cards. `Adjust week` is a quiet 44px-tall action immediately below the seven-day strip, not another primary button. A short latest-swap line and `Undo` occupy this same secondary area only when a previous mapping exists. Keep the ordinary Start action visible at 390×844 with the sheet closed; compress secondary copy before adding vertical space.

```text
Wed, Sep 9                        [Today]
Upper · Week 1 · Calibration
[‹]     Sep 6–12 / Week 1             [›]
[Su][Mo][Tu][We*][Th][Fr][Sa]  ← current schedule focus
Adjust week                 ← quiet, 44px target
Wed ↔ Thu swapped.  Undo     ← only latest, if present
──────────────────────────────────────────
Do now
Upper B
Moved from Thu, Sep 10
[             Start Upper B              ]
```

Selection and actual Today remain distinct. Week-strip focus uses the schedule response, never the original weekday template. Today header focus derives from its scheduled main block as it does now. Dates and week numbers remain calendar dates; a swap does not shift calibration weeks. Selecting a day keeps the existing date query and separate Start/Preview interactions.

### Sheet: source → target → review

Reuse the existing native `<dialog>` modal foundation with a dedicated week-adjustment component. Give it an accessible name, a bounded dynamic-viewport height, a scrollable body, and a separate bottom action region. No nested dialogs or new drawer library.

```text
SOURCE                         TARGET
Adjust week              [×]   Adjust week              [×]
Choose a day to move            [Back] Swap with which day?
Only future, unstarted work.    Moving: Thu, Sep 10 · Upper B
──────────────────────────     ──────────────────────────
Sun, Sep 6 · Lower              Sun, Sep 6 · Lower
Today or earlier · unavailable Today or earlier · unavailable
Mon, Sep 7 · Upper A            Mon, Sep 7 · Upper A
Handstand · Today or earlier    Handstand · Today or earlier
Tue, Sep 8 · Speed              Tue, Sep 8 · Speed
Fixed · linked knee check      Fixed · linked knee check
Wed, Sep 9 · Recovery       ›   Wed, Sep 9 · Recovery       ›
Optional walk                  Optional walk
Thu, Sep 10 · Upper B       ›   Thu, Sep 10 · Upper B
Handstand                      Selected day · unavailable
Fri, Sep 11 · Run           ›   Fri, Sep 11 · Run           ›
Optional muscle-up, handstand  Optional muscle-up, handstand
Sat, Sep 12 · Classes           Sat, Sep 12 · Classes
Fixed class day                Fixed class day
```

Each state has seven full-width rows, one semantic button per eligible row. Disabled rows retain readable reasons. Secondary membership wraps rather than truncating. Daily/date-bound work is separated from included movable work; do not imply flexibility moves with a bundle. Both source and target lists may scroll—the normal Today surface is inert underneath, not partly actionable through the sheet.

```text
REVIEW
Adjust week                                [×]
[Back] Review swap
──────────────────────────────────────────────
Wed, Sep 9
Recovery + optional walk
                  ↓
Upper B + handstand

Thu, Sep 10
Upper B + handstand
                  ↓
Recovery + optional walk

Flexibility stays on both days.
Your knee check-in from Tuesday stays Wednesday.
──────────────────────────────────────────────
[                 Confirm swap                ]
```

Source/target taps advance immediately without an extra Next button. Back from review keeps the source and returns to target; Back from target clears the source and returns to source. Close, backdrop, and Escape cancel the draft before submission. Closing never saves a selection.

During the one in-flight mutation, show `Saving…`, disable repeat submission and navigation, and announce the status. Keep the sheet mounted until the response settles; there is no promise of canceling a request already sent. After success, close, refresh schedule and the current Today date, preserve `/?date=…` and scroll position, and return focus to `Adjust week`. Do not automatically open or start the moved workout.

### Accessibility and interaction tokens

- All actions and eligible date rows: minimum 44×44px; row text and reasons use normal sentence case.
- Sheet: `aria-label="Adjust week"`; headings identify the current step. Use native modal focus containment. Initial focus goes to the step heading (`tabIndex=-1`); advancing or going Back moves focus to the new heading. Close restores focus to its trigger.
- Row accessible name: `Wednesday, Sep 9 · Recovery · Optional walk`; state and disabled reason are associated text, not color alone. The source row is marked selected in the target list.
- Preserve visible focus, reduced-motion behavior, safe-area padding, and 200% text zoom. At zoom, the sheet scrolls without clipping its header, reason text, or bottom action.
- No swipe gestures or focus changes when background data refreshes. Use a polite status message for success; errors are alerts within the sheet.

### Exact copy

| Context | Copy |
| --- | --- |
| Entry | `Adjust week` |
| Source title / help | `Choose a day to move` / `Only future, unstarted work can be swapped.` |
| Target title | `Swap with which day?` |
| Review title / action | `Review swap` / `Confirm swap` |
| Past/current disabled | `Today or earlier` |
| Tuesday disabled | `Fixed: linked next-morning knee check` |
| Saturday disabled | `Fixed class day` |
| Evidence lock | `Training already started or recorded` |
| Selected source | `Selected day` |
| No eligible pair | `No two future, unstarted days are available to swap this week.` |
| Anchor reminder | `Flexibility stays on both days.` |
| Wednesday reminder, when either date is Wednesday | `Your knee check-in from Tuesday stays Wednesday.` |
| Lower reminder, when included | `The Lower A/B variant is fixed when this swap is saved.` |
| Latest swap | `Wed, Sep 9 ↔ Thu, Sep 10 swapped.` followed by `Undo` |
| Undo disabled | `Undo unavailable: training started or a date has passed.` |
| Swap success / undo success | `Week updated.` / `Swap undone.` |
| Revision conflict | `This week changed. Review it again before swapping.` |
| Eligibility changed | `One of these days is no longer available. Choose again.` |
| Failed or uncertain save | `Could not confirm the change. Reload this week before trying again.` |
| Recovery action | `Reload week` |
| Stale removed block link | `This workout moved. Return to Today to open its current schedule.` |
| Moved provenance | `Moved from Thu, Sep 10` (use the original date, not the last intermediate slot) |

Dates and bundle names in these examples are generated from the selected week. Review always renders the actual two current bundles and both resulting destinations.

### Gym-context critique and decisions

The sheet is a deliberate, infrequent planning action; it must not compete with completing a set or starting today's work. Seven stacked rows are more legible and easier to hit than seven tiny swap targets. The existing week strip remains navigation, not a second selection mechanism inside the sheet. One review step is justified because moving a workout also moves its handstand/optional work; additional confirmation screens are not. Exact anchored-work copy prevents the most plausible misunderstanding. One-level Undo is sufficient; an activity log, rearrangement canvas, and generalized move editor would add decisions without improving this task.

## 5. Eligibility and data invariants

1. The server is authoritative. Use valid ISO calendar dates, the active program's start boundary, and its `America/Chicago` calendar date. Both dates must be **strictly later** than today, different, on or after the program start, in the same selected Sunday–Saturday week, and in the five movable slots. The active weekly schedule remains eligible after its nominal six-week duration. Reject invalid dates rather than allowing JavaScript date rollover.
2. A movable bundle is pristine only when every existing member has `status = not_started`, no start/completion timestamps, no replacement, no nonblank block note, and **no set or activity rows at all**, including incomplete rows. An absent block is unstarted. Any complete, partial, skipped, replaced, or started member locks the entire bundle.
3. Completed flexibility, Wednesday knee evidence, fixed blocks, and a date's own note remain attached to their date. They do not move and do not lock an otherwise untouched movable bundle. “Unstarted day” in this feature means its movable bundle, not unrelated daily work.
4. Expand identity defaults and validate a bijection over the five movable origin dates. There is exactly one main bundle in each movable slot, no duplicated origin, no missing bundle, and no fixed/date-bound key inside a bundle. Tuesday and Saturday are not mapping entries.
5. Revalidate at commit, not only when the sheet opens. Same-day midnight, a newly started optional block, or a changed revision can invalidate a draft. Return an error without a partial write.
6. Reconcile only the two changed dates and the explicitly identified pristine movable rows. Keep all date rows, date notes, fixed/date-bound rows and their IDs, sets, activities, and recorded blocks unchanged. Do not delete rows with evidence or use cascading deletes.
7. Moving a Sunday-origin bundle snapshots its current concrete `lower_a` or `lower_b` in the mapping. That identity follows the bundle through later swaps and Undo. Never resolve a moved Lower by the target weekday. Only a completed Lower counts toward the existing alternation; partial/skipped/replaced work does not. Other unresolved Lower slots retain completion-based selection. Resolve and pin from current evidence when committing, then return the saved identity in the response.
8. Undo compares the current and previous mappings to derive the last pair; it restores the previous mapping only if both current bundles remain future and pristine. Undo increments revision and clears `previous_mapping_json`: no redo and no multi-level history. A later successful swap replaces the previous snapshot. Started or past latest swaps stay visible with disabled Undo; do not erase their provenance.
9. Existing recorded history stays on the actual scheduled/performed date. Swapping or inspecting a week alone does not create a History entry. Moving a bundle does not edit its prescription, actuals, units, baselines, or required/optional semantics.

## 6. Minimal persistence and API

### One additive table

```text
week_adjustments
  program_id            text, FK programs.id       ┐ composite primary key
  week_start            ISO Sunday date            ┘
  mapping_json          JSON object, not null
  previous_mapping_json JSON object, nullable
  revision              integer, not null, >= 0
  updated_at            timestamp, not null
```

SQLite stores ISO date/timestamp strings and JSON text; Postgres uses `date`, `timestamptz`, and `jsonb`. No row means an identity schedule at revision 0. Normal day materialization may lazily create an equivalent `{}` row at revision 0 so creation and swapping can coordinate on that ordinary row. Merely reading the week schedule does not need to insert it. The table is the current snapshot, not an audit/event log.

Use a sparse destination-date → origin descriptor mapping. Missing destinations imply their own origin. Keep an identity entry only when needed to retain a pinned Lower variant.

```ts
type BundleOrigin = {
  originDate: string;
  lowerVariant?: "lower_a" | "lower_b"; // only a Sunday-origin bundle
};
type WeekMapping = Record<string, BundleOrigin>;

// Wed/Thu swap in week 1
const example: WeekMapping = {
  "2026-09-09": { originDate: "2026-09-10" },
  "2026-09-10": { originDate: "2026-09-09" }
};
```

Before the first swap involving Lower, pin the same resolved variant in the before and after snapshots. This permits Undo to return that exact bundle to Sunday without re-running alternation. Validate stored mappings; malformed data fails closed rather than silently falling back to the template and overwriting rows.

### GET `/api/week-adjustments?weekStart=YYYY-MM-DD`

```ts
type WeekScheduleResponse = {
  program: ProgramSummary;
  weekStart: string;
  weekEnd: string;
  today: string; // authoritative Chicago date
  revision: number;
  days: Array<{
    date: string;
    dayName: string;
    focus: string; // scheduled, not template focus
    movableBundle: null | {
      originDate: string;
      originDayName: string;
      adjusted: boolean;
      mainBlockKey: string;
      name: string;
      blocks: Array<{ key: string; name: string; required: boolean }>;
    };
    anchoredBlocks: Array<{
      key: string;
      name: string;
      reason: "daily" | "fixed_event" | "linked_check_in";
    }>;
    canSwap: boolean;
    unavailableReason: null | "past_or_today" | "fixed_day" | "bundle_started";
  }>;
  undo: null | {
    dates: [string, string]; // derive by comparing snapshots; do not store a last-operation object
    canUndo: boolean;
    unavailableReason: null | "past_or_today" | "bundle_started";
  };
};
```

GET reads the policy, mapping, and existing evidence summaries without materializing seven days. A week with no available pair still returns its full schedule for navigation and readable disabled reasons.

### POST `/api/week-adjustments`

```ts
type WeekAdjustmentInput =
  | { action: "swap"; weekStart: string; fromDate: string; toDate: string; expectedRevision: number }
  | { action: "undo"; weekStart: string; expectedRevision: number };

type WeekAdjustmentResponse = {
  schedule: WeekScheduleResponse;
  changedDates: [string, string];
};
```

Return 200 after commit; 400 for invalid input, fixed/out-of-range/same-day/ineligible requests or unavailable Undo; 409 with a stable `STALE_WEEK` code when revision differs. Extend the small existing API error handler only as needed to represent this conflict. Do not add operation IDs, an idempotency ledger, an `idempotent` result flag, or automatic mutation retries.

A client submission latch is set synchronously before awaiting POST. Repeated clicks produce one request. A duplicate request with the old revision cannot swap back: it gets 409. An uncertain network response is resolved by reloading GET and reviewing the authoritative state, never by replaying the mutation blindly.

### Existing block and export responses

Add derived provenance to every hydrated block in Today, block detail/preview, History, and Review:

```ts
schedule: {
  role: "movable_bundle" | "date_bound" | "fixed_event";
  plannedDate: string;
  scheduledDate: string;
  adjusted: boolean;
}
```

For date-bound/fixed blocks both dates are the same. For a moved bundle, `plannedDate` is its original slot even after several swaps; `scheduledDate` is the stored day date. Show the one-line moved label only when adjusted. JSON export adds `weekAdjustments` with both mappings, revision, and timestamp, plus the same provenance per exported block. Preserve all existing raw evidence and date fields; do not replace the export with a schedule-only format.

## 7. Request flow and evidence protection

```text
Today selected week → GET schedule → strip + Adjust week sheet
                                         │ source → target → review
                                         ▼
POST dates + expectedRevision → validate → one database transaction
    read/compare week row → revalidate two current bundles
    compute swap/Undo + Lower snapshot → reconcile pristine rows
    store mapping + previous + revision + timestamp → commit
                                         │
                       response schedule + changedDates
                                         ▼
      close sheet → refresh same Today date → restore trigger focus
```

Both read paths need one small pure schedule resolver: original plan + explicit policy + expanded mapping + resolved Lower → ordered blocks and provenance. Reuse it in day creation, hydration, block lookup, ordering, week focus, History/Review, and export. Merely replacing `planForDay` on Today would leave moved workout routes unable to resolve their prescriptions. Do not apply scheduling logic to baseline/history dates: those remain actual dates.

Mutation reconciliation deletes/recreates **all and only** the two pristine movable bundles, including same-key rows, leaving anchored rows untouched. Give recreated movable blocks fresh opaque IDs (`block_${randomUUID()}`) using the existing text primary key; subsequent `ensureDay` reads existing rows by `(day_id, block_key)` instead of assuming an ID can be reconstructed. This prevents an old tab from writing into a swapped-in same-key `handstand_five` or an Undo-created row. No new ID column or operation record is needed. A stale removed ID returns not-found with a return-to-Today action; block writes must check their affected-row count, not report a successful zero-row update.

Keep comparison, evidence checks, row reconciliation, and mapping update inside one transaction. Concurrent first adjustments use insert-on-conflict followed by revision comparison, not a read-then-unconditional insert. A single conditional revision update must affect exactly one row. Any failed evidence condition, stale row, foreign-key conflict, or reconciliation failure rolls the entire transaction back.

The concrete transaction discipline is deliberately small:

- **SQLite:** use `db.$client.transaction(...).immediate()` around swap/Undo and the database portions of `ensureDay`, `mutateBlock`, `writeSet`, and `writeActivity`. Obtain the write lock before reading revision or evidence. Commit before hydrating the response; use a transaction-local materialization helper rather than nesting immediate transactions.
- **Postgres materialization and swap/Undo:** inside `sql.begin`, insert the identity week row on conflict do nothing, then `SELECT ... FOR UPDATE` that exact week row before resolving the mapping or creating blocks. Check the expected revision for mutations. Lock existing movable blocks on both dates with `FOR UPDATE OF b` in stable block-ID order; then re-read evidence, reconcile, and conditionally write the new revision. `ensureDay` uses this same week-row discipline so it cannot recreate the old template while a swap is in flight.
- **Postgres evidence writers:** inside `sql.begin`, select the exact parent block `FOR UPDATE`, then validate and write the block/set/activity. Commit before response hydration or `getToday` can acquire a week row. This lock order avoids a block→week/ week→block deadlock. A start/save that wins makes the later swap ineligible; a swap that wins removes the old ID and the later write returns not-found.

These are ordinary transactions on the rows being changed, not a new application/advisory lock, week job queue, or global serializer. Preserve foreign keys as a backstop. The existing lower-alternation advisory lock can remain, but must not be expanded into the adjustment feature. Apply the full pristine definition to Lower materialization as well; it must not replace a supposedly unstarted row that already has a timestamp, note, replacement, or evidence.

## 8. SQLite / Postgres parity

| Concern | SQLite | Direct Postgres |
| --- | --- | --- |
| Schema | New `drizzle/0001_week_adjustments.sql`; Drizzle schema entry | New checked-in `supabase/migrations/20260907130000_week_adjustments.sql` |
| Apply | Add new idempotent migration to current runner's explicit ordered list | Add new idempotent migration to production runner's explicit ordered list |
| JSON/date | Validate parsed text; ISO calendar strings | Validate parsed JSONB; use existing `textDate` normalization |
| Atomicity | Immediate transaction and checked writes | `sql.begin`, targeted ordinary row consistency and checked writes |
| Runtime | Default local SQLite when `DATABASE_URL` is unset | Existing direct Postgres dispatch when configured; `prepare: false` remains |
| Integrity | Foreign keys, composite week PK, revision check | Same constraints and externally observable conflicts/results |

Apply each migration twice in disposable databases and assert idempotence plus unchanged prior evidence. Do not edit the initial schema to pretend existing installations receive the table. Keep migrations additive; no record backfill is necessary because absence means identity. Do not run Postgres DDL in a Vercel request. No hosted adapter, DB export/import cycle, extra connection layer, or unrelated deployment change belongs in this work.

## 9. File touch map and ownership

| Owner | Files / responsibility |
| --- | --- |
| Backend | `src/data/block-1.ts` movement policy; `src/lib/contracts.ts`; a small pure `src/lib/week-schedule.ts` resolver; `src/db/schema.ts`; both new SQL migrations and explicit migration runners |
| Backend | `src/lib/server/training-data.ts`, `production-data.ts`, `runtime-training-data.ts`, `validation.ts`, `api.ts`; new `src/app/api/week-adjustments/route.ts`; existing reads/writes only where schedule resolution or transactional evidence protection requires it |
| Frontend | New `src/components/week-adjustment.tsx`; `today.tsx`, `training-week.tsx`, `history.tsx`, `review.tsx`; existing client week/format helpers and `src/app/globals.css`; `ui.tsx` only for narrowly required modal behavior |
| Frontend | Show moved provenance in the existing preview and relevant detail surfaces; preserve current route/date return, loading/error handling, unit conversion, comments, and timers |
| Backend tests | New isolated schedule repository/API tests; direct Postgres parity tests against a disposable database; existing backend tests remain |
| UX QA | New `tests/e2e/week-adjustment.spec.ts`; isolated fixtures/clock setup as needed; existing full acceptance suite; phone, zoom, keyboard, and desktop review |
| Coordinator/docs | Update UX-SPEC and acceptance criteria after implementation, then add README plan link. Release review, exact-file staging, and database-preservation checks |

The existing Program UI needs no schedule override. Do not change package dependencies unless a concrete blocker is demonstrated; none is expected. Do not mix source ownership or modify secrets, runtime data, unrelated deployment files, or QA artifacts as product code.

## 10. Staged implementation order

1. Freeze the contracts and movement policy above. Add pure mapping/resolver tests first, including Sunday variant pinning and sparse-map bijection. No UI mock data becomes a default path.
2. Add both additive migrations, schema, and explicit migration-runner entries. Prove identity behavior and double-apply safety against populated disposable databases.
3. Implement SQLite and direct Postgres GET/POST with the same transaction rules, stale conflict, one-level Undo, and fresh pristine block identities. Add repository/race tests before exposing the UI action.
4. Integrate the resolver into **all** read/materialization paths and export. Prove moved block routes work and old pristine routes cannot silently save. Keep Program and evidence-only History behavior unchanged.
5. Wire schedule-aware week labels, the three-state sheet, compact Undo, and moved copy to real endpoints. Preserve selected date and core Today Start visibility. Add focused UI/keyboard tests.
6. Run finite acceptance and parity checks below, independent visual QA, and root review. Only then update cross-references and seek explicit commit/release authorization. No implementation, test, or release action is authorized by this plan document itself.

## 11. Finite acceptance gate

Use frozen/injected server Chicago dates in tests; browser clock changes alone do not control server eligibility. Use isolated SQLite and disposable Postgres databases, never the user's local database or the deployed personal database.

1. **Identity:** no adjustment row gives original seven-day focus, original prescriptions, revision 0, no Undo. GET week does not add days/History entries.
2. **Happy swap:** on Sep 7, swap Sep 9/10. Assert exact main/secondary memberships, no duplicate bundles, unchanged flexibility IDs/evidence, unchanged Wednesday knee ID/evidence, correct required counts, and one revision increment.
3. **Full policy:** each of the five movable origin bundles retains its membership and required flags at every permitted destination; Tuesday/Saturday are rejected as both source and target. Friday replacement capability follows `easy_run`.
4. **Calendar boundaries:** reject same date, current/past date, malformed/rolled-over date, cross-week date, non-Sunday week start, and either side before the Sep 6 program start. Accept weeks after Oct 17 while this program remains active. Cover Chicago midnight and DST-style calendar arithmetic independently of UTC date.
5. **Evidence locks:** table-driven checks for start timestamp, each terminal status, note, replacement, incomplete/completed set, and any activity. An optional member's evidence locks the bundle. Date-bound evidence/day notes are unchanged and do not lock unrelated work.
6. **Lower:** move both Lower A and Lower B fixtures, reload, swap again, and Undo. Assert pinned identity follows origin; later completion evidence cannot rewrite it. Only Complete advances unresolved alternation; no duplicate Lower appears on the original Sunday.
7. **Undo:** restore both mappings and exact memberships, clear previous snapshot, increment revision; no redo. A second swap replaces the Undo target. Starting either bundle or passing either date disables/rejects Undo without mutating evidence.
8. **Conflicts and atomicity:** two swaps with one revision produce one success and one 409; repeated same POST never swaps back. Race Start/set/activity creation with swap: one operation wins and the other fails safely, with no lost evidence. Inject failure after pristine deletion and prove full rollback. Cover same-key handstand IDs and stale tabs across swap/Undo.
9. **Read/export consistency:** Today, week focus, direct moved block route, preview, History, Review, and JSON show the same origin/scheduled date and concrete prescription. Program stays original. Unperformed swaps and Review reads do not pollute History. Complete moved work appears only on its actual date.
10. **Sheet controls:** source → target → review; Back reverses; Close/backdrop/Escape before submit cause no write; source cannot target itself; exact anchor reminders; disabled reasons; saving latch prevents a second request; 409 and uncertain response require fresh review. Success/Undo retain selected query date and focus.
11. **Phone/accessibility:** at 390×844 closed-sheet Start is visible and unobscured; rows and controls meet 44px; seven rows scroll inside sheet without background interaction; review confirmation is reachable; keyboard focus is contained/restored; 200% text zoom and reduced motion work; no color-only meaning or horizontal overflow.
12. **Regression and parity:** full existing acceptance suite, client timer/control tests, backend tests, lint, typecheck, and webpack build pass. Run the same repository invariants against real disposable Postgres—not merely date-format unit tests—and verify double migration/data fingerprints in both DBs. Zero browser console/page errors in independent production-build QA.

## 12. Release and rollback

Before release, review only the scoped diff; run the complete gate; independently inspect phone/source/target/review/success/locked-Undo views. Confirm no concurrent source changes. Commit only approved source/docs/tests/migrations, never DB files, `.env`, secrets, screenshots, or runtime artifacts. Hosted release remains subject to the existing private-data exposure warning; this feature does not solve authentication.

For local release, fingerprint user record tables before migration, leave `DATABASE_URL` unset, apply the idempotent migration, build/restart only the training-log process, and perform read-only HTTP health/selected-date/block checks. Compare existing record rows before/after; the new empty adjustment table is expected, changed recorded evidence is not. Do not run acceptance tests or a trial swap on the user's database. Hosted migration uses the direct migration connection, separately from request handling, after disposable-Postgres validation and explicit release authority.

Rollback is additive and evidence-preserving. Before any adjustment exists, the previous application can run with the unused table left in place. **After a swap exists, do not deploy the old template-only reader:** it could recreate the original blocks or fail to hydrate moved records. Disable only new adjustment writes/the entry action while retaining schedule-aware readers and the table, then fix forward. User Undo is available only while its normal rules allow it; it is not a data-erasing operational rollback. Never drop the table or reverse a recorded move by rewriting history.

## 13. Locked decisions and feasibility

All product and implementation choices needed to start are resolved: swap only; future strict comparison; same calendar week; five explicit movable slots; fixed Tuesday/Saturday; date-bound daily flexibility/knee check; bundle-level evidence locks; one current mapping and one previous snapshot; revision conflict; client duplicate-submit latch; fresh IDs for reconciled pristine blocks; Lower identity pinned at commit; schedule-aware reads/provenance; original Program; evidence-only History; real SQLite/Postgres parity; no extra infrastructure.

No unresolved product decisions remain. The work is feasible in the present architecture without new dependencies. It is not solely a calendar UI change: the bounded backend work is necessary because current day creation, ordering, and prescription lookup assume the original weekday. The release gate requires a disposable Postgres environment; absent that environment, implementation can proceed locally, but hosted parity must not be claimed or released as verified.
