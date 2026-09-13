# Workout Execution Enhancements — Technical Design Document

**Status:** Implemented locally; not deployed
**Date:** 2026-09-13
**Scope:** In-progress strength workouts, historical exercise evidence, and session-only workout changes
**Product source:** [`WORKOUT-UX-EXPANSION.md`](WORKOUT-UX-EXPANSION.md)
**Visual source:** [`DESIGN-SYSTEM-V2.md`](DESIGN-SYSTEM-V2.md)
**Data-access source:** [`DATA-ACCESS-CONTRACTS.md`](DATA-ACCESS-CONTRACTS.md)

## 1. Decision summary

This design adds five related capabilities without turning the workout player into a general program builder:

1. Correct a completed set while the rest timer continues.
2. Show the last comparable exposure and a truthful all-time load record, then preload each current set from the matching prior set.
3. Change, add, edit, skip, or reorder exercises for this workout only through `Workout details`.
4. Add the existing generic open warm-up timer to Lower A and Lower B.
5. Add concise static technique cues and curated YouTube links.

The load-bearing technical decisions are:

- **Records remain derived data.** Do not add a mutable `max_weight` column or an `exercise_records` cache. Calculate the record in one set-based history projection when the workout is loaded.
- **Set and activity writes return deltas.** They do not re-read and re-aggregate the entire block after every save. The client merges the committed row into its already-loaded block.
- **Started workouts get a frozen session prescription.** Session changes modify that snapshot, never the versioned program JSON.
- **Historical plan selection follows `days.program_id`.** It must not reinterpret an old workout through whichever program is active today.
- **One overlay state owns all workout sheets.** Rest, focus, and drafts remain independent; details, set correction, exercise modification, and finish review cannot be open simultaneously.
- **PostgreSQL reads stay bounded.** Exercise memory for every relevant exercise is returned by one bulk query, independent of the number of activities or historical sets returned.

## 2. Goals and non-goals

### Goals

- Keep the active workout focused on one exercise, one set, and one filled primary action.
- Make a just-saved set correctable in two taps without disturbing rest.
- Preserve deliberate load and rep differences across sets from the prior workout.
- Show a defensible record without pretending that it is a prescription.
- Let a gym constraint be handled without leaving or permanently editing the program.
- Preserve the difference between prescribed work and performed work in History, Review, and export.
- Keep SQLite and PostgreSQL behavior equivalent.
- Reduce exposure to connection failures and post-commit ambiguity.

### NOT in scope

- A generic program builder or durable program-editing UI.
- Creating a brand-new exercise definition during a workout. The first release searches exercises already known to the versioned program; arbitrary exercise creation should wait for evidence that it is needed.
- A cached record table, record column, materialized view, Redis cache, or background worker.
- Rep-range records, estimated one-rep max, volume records, “best workout,” progression recommendations, or record celebrations.
- Comparing named bands without an explicitly verified band ordering.
- Automatically changing today’s target to match the historical record.
- Live YouTube search, embedded video, autoplay, generated coaching, form diagnosis, or injury advice.
- A full offline write queue. Failed inputs remain on the current screen, but closing or reloading the tab can discard an unsaved draft.
- Supporting the same exercise identity twice in one workout. The server rejects a duplicate and routes the user to the existing slot.
- Set-level collaborative editing. This remains a single-user app; two open tabs use last-write-wins for set corrections.

## 3. What already exists and will be reused

| Need | Existing implementation | Decision |
| --- | --- | --- |
| Completed-set update | `POST /api/sets` accepts a set `id` and updates the row | Reuse; add a Rest shortcut and a smaller response contract |
| Rest persistence | Rest state is stored in set `details.restTimer` and derived from timestamps | Reuse unchanged; never start a second timer for correction |
| Older-set editing | `Workout details → Recorded sets and previous training` | Keep as the route to any older saved set |
| Prior block evidence | `TrainingBlock.previousPerformance` contains the prior same-block sets | Keep for block-level history, but do not use it as the exercise-memory contract |
| Single-set baseline | `ExerciseBaseline` provides one prior logged set | Retain for compatibility during rollout, then stop using it for set-by-set preload |
| Workout details entry | Visible button beside passive progress segments | Reuse as the only first-release entry to workout modification |
| Exercise ordering | Workout details already lists exercises and can navigate to them | Extend the rows with explicit `More` actions; do not make progress segments interactive |
| Lower/upper activity player | `ActivityForm` already renders `Generic warm-up` as an open timer | Reuse exactly for lower workouts |
| Database connection lifecycle | One process-wide PostgreSQL pool, attached to the Vercel lifecycle, with bounded timeouts | Keep; do not create a client per request or helper |
| Read-query contracts | Route inventory, cardinality checks, query budgets, and no-write checks exist | Extend and enforce for block detail |

## 4. Cohesive user flow and screen ownership

All five features touch the active workout. They must not each add their own card, modal boolean, or competing primary action.

```text
Today
  |
  v
Active workout ------------------------------------------------------+
  |                                                                  |
  | one exercise + evidence + values + Complete set                  |
  |                                                                  |
  +-- Workout details --> navigate / change / add / edit / reorder --+
  |
  +-- Complete set --> committed set delta --> Rest
                                                |
                                                +-- Edit saved set
                                                |      |
                                                |      +-- Save --> same Rest clock
                                                |      +-- Cancel -> same Rest clock
                                                |
                                                +-- Start next set/exercise
                                                +-- Review workout
```

### Active-set vertical order

1. Back route and workout elapsed time.
2. Passive progress segments and `Workout details`.
3. Exercise name, set number, rep/RIR prescription.
4. Previous-exposure grid and one record line.
5. Collapsed utility row: `Technique` and `Watch 0:42 ↗` when available.
6. Load, reps, and RIR inputs.
7. Optional comment.
8. One filled action: `Complete set N`.

The memory module replaces the current multi-line suggestion cue; it is not added as a second panel. It uses rules and typography, not a card.

### Phone fit rules

- Up to four historical sets render as columns.
- Five or more sets render as compact rows (`Set 5 · 140 lb · 5 reps · RIR 2`) so there is no horizontal scrolling.
- Named-band values use the row layout when labels would make columns illegible.
- The matching historical set uses stronger text and `aria-current`; it does not use a new accent color.
- Missing values display `—`, never `0` or an invented result.
- `Technique` is collapsed by default. Expanding it may make the page scroll, but must not cover or replace the primary action.
- At 375×667, 390×844, 430×932, and desktop widths there is no horizontal overflow. At least the current values and primary action remain reachable without dismissing the screen.

### Workout-details row behavior

Each row has two separate targets, not nested buttons:

- The main row opens that exercise. During rest its accessible name remains explicit: `End rest and open Bench press`.
- `More` opens actions for that exercise without ending rest.

Actions vary by state:

| Exercise state | Available actions |
| --- | --- |
| Completed | View/edit recorded sets |
| Partially recorded | Edit recorded sets; add a set; replace remaining work |
| Unstarted prescribed | Change exercise; edit this workout’s prescription; move; skip |
| Unstarted added | Edit; move; remove |
| Added with recorded sets | Edit recorded sets; add a set; replace remaining work |

Warm-up stays pinned first. Completed slots keep their relative order. Only unstarted future slots can move around one another.

## 5. Client state design

The current independent `drawer`, `editing`, and `review` booleans permit impossible combinations as more sheets are added. Replace only those modal booleans with a discriminated union; keep the existing `block`, `drafts`, `focus`, `rest`, and queued rest writes.

```ts
type WorkoutOverlay =
  | { kind: "details" }
  | { kind: "edit-set"; focus: Focus; returnTo: "rest" | "details" | "review" }
  | { kind: "exercise-actions"; slotId: string }
  | { kind: "replace-exercise"; slotId: string }
  | { kind: "add-exercise" }
  | { kind: "edit-prescription"; slotId: string }
  | { kind: "finish-review" }
  | null;
```

Rendering precedence is:

```text
terminal block
  > base state (rest | active entry | activity)
  > at most one overlay
```

An overlay never owns timer time. `rest` remains live underneath it and is calculated from timestamps, so rendering delays, a network request, or a sheet transition cannot reset the timer.

### Draft ownership

- Saved rows are server truth.
- Unsaved set drafts remain local until `Complete set` or `Save changes` succeeds.
- A request failure leaves the draft and overlay open.
- A successful set response is merged by set `id`; a new set can also be matched by `(blockId, exerciseKey, setNumber)` until its server `id` arrives.
- A historical preload marks the draft source but not `touched`.
- Any direct user change marks it `touched`; no later memory/carry operation overwrites it.

## 6. Correcting a completed set during rest

### Interaction

Rest’s confirmation becomes:

```text
✓ Weighted pull-up · set 2 saved                       Edit
```

`Edit` opens the existing set-entry controls in correction mode. A compact line at the top reads `Rest running · 01:37` or `Rest paused · 01:37`. Save and Cancel return directly to Rest, not to Workout details.

Opening an older set from Workout details uses the same correction component but returns to Workout details. Opening a missing-detail correction from finish review returns to finish review.

### Timer rules

- Opening, cancelling, submitting, succeeding, or failing never changes `rest.startedAt`, `pausedAt`, `pausedMs`, `targetSeconds`, or `endedAt`.
- A correction to the set currently owning the timer preserves the existing `details.restTimer` object.
- `Save changes` waits for any queued Pause/Resume/+30 write to settle before updating the set, as the current code already does.
- The rest clock continues visually during the request and reconciles from timestamps when the response arrives.
- The user cannot also start the next set while a correction overlay is open.

### Correction side effects

- The existing set row is updated by `id`; no insert path is used.
- Correcting load, reps, RIR, unit, variation, or note does not alter already-touched later drafts.
- If the immediately following draft is untouched, do not silently rewrite it. After save, offer the quiet action `Use for next set` only when the corrected load/reps differ from that draft.
- Closing an untouched correction is immediate. Closing a changed correction asks `Discard changes?`.

## 7. Exercise memory and record semantics

### Separate evidence from suggestion

`ExerciseBaseline` currently conflates one observed set with a starting suggestion. Add a dedicated evidence contract rather than stretching it further:

```ts
interface ExerciseMemorySet {
  setNumber: number;
  loadMode: LoadMode;
  loadValue: number | null;
  loadUnit: "lb" | "kg" | null;
  bandLabel: string | null;
  reps: number | null;
  leftReps: number | null;
  rightReps: number | null;
  rir: number | null;
  variation: string | null;
}

interface ExerciseRecord {
  kind: "heaviest" | "least_assistance";
  date: string;
  set: ExerciseMemorySet;
}

interface ExerciseMemory {
  lastExposure: null | {
    date: string;
    blockId: string;
    sets: ExerciseMemorySet[];
  };
  record: ExerciseRecord | null;
}
```

The block-detail response includes an `exerciseMemory` map keyed by stable exercise key. Memory rows intentionally omit comments, rest-timer internals, and unrelated `details` fields.

### “Last workout” definition

For each requested exercise, the last exposure is the latest earlier calendar date containing at least one completed set for that stable exercise key. It returns every completed set for that exercise in that block, ordered by `setNumber` and then row `id`.

- The current calendar date is excluded, so the evidence remains stable during the workout.
- An incomplete draft is excluded.
- Same-day duplicate sessions are not merged. This first release treats “previous workout” as an earlier date, matching the app’s daily model.
- Different block keys do not matter. A bench set in another approved workout is still an exposure to bench.
- Load mode stays on each set; incompatible modes are shown but are not used as preload values.

### Preload algorithm

For current set `N`:

1. Keep an existing actual row.
2. Keep an already-touched local draft.
3. Otherwise use set `N` from the last exposure when its load mode is compatible.
4. If no matching historical set exists and today’s set `N-1` has just completed, carry that set into the untouched draft.
5. Otherwise use the existing plan reference or blank/default behavior.

Copied fields are load mode, original load value/unit or band label, reps, and left/right reps. RIR, note, quality, distance, contact height, and other observed details begin blank.

### Comparable identity and variations

A raw exercise key is comparable only when it represents the same movement and loading meaning.

- Stable movements such as `bench_press` and `weighted_pull_up` are comparable by exercise key and load mode.
- Combined activities such as `chest_supported_or_cable_row` can show the last exposure with its recorded variation, but do not show a numeric record until the program provides stable discrete variation keys.
- A change from external weight to machine assistance is not comparable.
- Named bands remain named strings and receive no numeric record without approved ordering metadata.

This deliberately prefers “no record” to a confident but false comparison between different machines, variations, or assistance systems.

### Record definition

Eligible rows must be completed, earlier than the workout date, have a finite non-negative numeric load, and have a recorded rep result.

| Load mode | Record | Ranking |
| --- | --- | --- |
| `external_weight` | `Heaviest recorded` | Highest unit-normalized load |
| `added_weight` | `Heaviest recorded` | Highest unit-normalized added load |
| `machine_assistance` | `Least assistance recorded` | Lowest unit-normalized assistance |
| `named_band_assistance` | None | Bands have no verified numeric ordering |
| `bodyweight` | None | Body mass is not stored with the set |
| `no_load` | None | No meaningful load record |

For ranking only, kilograms are converted to pounds with `1 kg = 2.2046226218 lb`. The selected row’s original number and original unit are returned and displayed; the database value is never rewritten.

Tie-breaks are deterministic:

1. Better comparable load.
2. More reps at that exact load, using the lower side for a unilateral result.
3. More recent date.
4. Higher row `id`.

The UI says `Heaviest recorded`, not `Max`, `Target`, or `Best workout`. There is no details link and no automatic preload from the record.

## 8. Why the record is not stored

There is currently no canonical exercise table on which a `max_weight` column could safely live. More importantly, a stored maximum is invalidated by normal behavior:

- the record set is corrected downward;
- its load mode or unit is corrected;
- the set is made incomplete;
- two units must be compared;
- machine assistance uses a minimum, not a maximum;
- a composite variation stops being comparable;
- imported or backfilled history predates the cached value.

A cached summary would therefore require a transactional invalidation system and a full historical recomputation on several write paths. That is more complex and more failure-prone than reading a few thousand personal training rows.

The chosen query uses `row_number()` rather than `max(load_value)` because the app must return the reps, date, original unit, and source row associated with the winning load.

```text
requested exercise keys
       |
       +--> latest exposure per key --> all sets from that exposure
       |
       +--> eligible numeric rows --> normalize for ranking
                                      --> row_number per key/mode
                                      --> winning original row
```

The existing `(exercise_key, completed_at)` history index is sufficient for the expected single-user volume. Do not add an expression index until `EXPLAIN ANALYZE` or production timing shows the query is material. Reconsider a cached projection only if either condition is sustained:

- block-detail p95 exceeds 400 ms with the database connection already warm; or
- an exercise accumulates more than 100,000 completed sets.

## 9. Database and read-path design

### Block-detail query budget

Close the existing open block-detail debt and enforce a warm PostgreSQL ceiling of **three application statements**, independent of the number of activities and historical rows:

```text
1. block-context
   block + day + day.program + week mapping needed for schedule metadata

2. current-evidence
   all current sets + non-set activities for the block

3. exercise-memory
   last exposure + winning record for all requested exercise keys
```

Queries 2 and 3 may run concurrently through the existing pool of two connections. There is no query inside an activity loop.

The exercise-memory query accepts all exercise keys known to the current program library. This lets the add/change sheet rank and seed a selected known exercise without opening a second endpoint or connection. The list is small, deduplicated in memory, and parameterized.

SQLite implements the same semantics with a fixed number of window/CTE queries and assembles tagged rows in memory. It must not keep the current per-activity `resolvedBaseline()` query pattern.

### Read purity and program selection

- Remove runtime program seeding from `activePlan()` and every GET path.
- Seed immutable program versions through the explicit migration/seed command.
- A materialized day loads its program through `days.program_id`.
- The active program is used only to resolve a date that has not yet been materialized.
- A started block uses its frozen session prescription when present.
- GET never creates a day, block, snapshot, week adjustment, or program.

These rules prevent a connection hiccup during a hidden write from breaking a read and prevent an old workout from changing when a new program activates.

### Write responses are deltas

Today, set and activity writes commit and then call `getBlock()`. That creates two problems: it reruns historical aggregation after every tap, and a post-commit read can fail even though the write succeeded.

Change the contracts to:

```ts
interface SetWriteResponse {
  set: SetEntry;
  prescribedRestSeconds: number | null;
}

interface ActivityWriteResponse {
  activity: ActivityEntry;
}
```

The client merges the returned row into `block.actual`. Block-lifecycle mutations may still return Today because they intentionally change scheduling/completion context and occur once per block, not once per set.

This means exercise memory is calculated on initial block load or an explicit block refresh, not after every set save. It also creates a clean commit boundary: a successful HTTP response contains exactly what committed.

## 10. PostgreSQL connection and failure behavior

Keep the existing production adapter choices:

- one process-wide pool per runtime instance;
- Vercel lifecycle attachment;
- maximum two connections for this single-user app;
- 5-second connection timeout;
- 15-second query timeout;
- destroy a client after a failed or ambiguous transaction;
- parameterized statements;
- no automatic retry of a transaction whose commit outcome is unknown.

### Failure classification

| Failure | HTTP behavior | User behavior |
| --- | --- | --- |
| Initial block read connection failure | `503 SERVICE_UNAVAILABLE` | Full-screen factual error and `Retry`; do not render a partial prescription |
| Initial block read timeout | `504 DATABASE_TIMEOUT` | Same recoverable Retry state |
| Set/activity save fails before commit | `503/504` | Keep values and focus; show `Not saved. Try again.` |
| Response lost after idempotent set upsert | Retry is safe because `(block_id, exercise_key, set_number)` is unique | Keep draft; retry replaces the same logical row rather than adding a duplicate |
| Correction response lost | Retry by set `id` | Keep correction open; no duplicate row |
| Session-prescription write conflicts | `409 STALE_WORKOUT` | Refetch block, show `Workout changed in another tab. Review the updated order.` |
| Session-prescription commit is ambiguous | Do not blindly replay against a stale revision | Refetch; if the change is present, continue, otherwise let the user submit again |

Server logs should include route, query label, duration, sanitized PostgreSQL error code, and a request correlation id. They must not include `DATABASE_URL`, workout notes, exercise comments, or the full SQL parameter payload.

No new health endpoint or external monitoring service is required for this feature. The read-budget tests and existing operational error mapping are the immediate reliability controls.

## 11. Frozen session prescription

### Schema change

Add two columns to `blocks` in both SQLite and PostgreSQL:

| Column | SQLite | PostgreSQL | Purpose |
| --- | --- | --- | --- |
| `session_prescription_json` | nullable `TEXT` | nullable `jsonb` | Frozen original and effective activities for a started workout |
| `prescription_revision` | `INTEGER NOT NULL DEFAULT 0` | `integer NOT NULL DEFAULT 0` | Optimistic concurrency for workout modifications |

Do not add a record/max column.

### Snapshot shape

```ts
interface SessionPrescriptionSnapshot {
  schemaVersion: 1;
  sourceProgram: { id: string; version: string };
  block: {
    key: string;
    name: string;
    kind: string;
    category: BlockCategory;
    required: boolean;
    estimatedMinutes: number;
    summary: string;
    setupNotes?: string;
  };
  slots: SessionActivitySlot[];
  changes: SessionPrescriptionChange[];
}

interface SessionActivitySlot {
  slotId: string;
  original: PrescriptionActivity | null;
  effective: PrescriptionActivity;
  disposition: "active" | "skipped";
  countsTowardCompletion: boolean;
  provenance:
    | { kind: "prescribed" }
    | { kind: "added"; addedAt: string }
    | {
        kind: "replacement";
        replacedActivityKey: string;
        replacedActivityName: string;
        replacedAfterCompletedSets: number;
        reason: string | null;
        changedAt: string;
      };
}
```

- Prescribed `slotId` is the original activity key.
- Added `slotId` is a generated UUID prefixed with `added:`.
- The effective exercise key remains the stable identity used by historical memory.
- Effective exercise keys must be unique within a block.
- Added slots default to `countsTowardCompletion: false`; abandoning an extra does not falsify adherence to the prescribed workout.
- A replacement satisfies the original required slot when its effective prescription is completed.
- A skipped required slot prevents a `complete` finish and yields `partial`.

The `changes` array is a small audit trail used for History/Review wording. It is not queried for analytics.

### Snapshot lifecycle

```text
virtual/not-started block
       |
       | explicit Start mutation
       v
lock block -> resolve plan from day.program_id -> validate -> store snapshot -> in_progress
                                                          |
                                                          +-- modify snapshot with revision checks
                                                          +-- save actual sets/activities
                                                          +-- render same snapshot in History/Review/export
```

- Start writes the snapshot in the same transaction as `status = in_progress`.
- Direct set/activity writes defensively materialize the snapshot if an older client reaches them first.
- Existing blocks with no snapshot fall back to the program referenced by their day. Their first explicit modification creates a snapshot transactionally.
- No GET performs a backfill.

## 12. Workout-modification API

Use a dedicated mutation route so block lifecycle actions do not become an unbounded union:

`PATCH /api/blocks/:id/prescription`

Every request contains `expectedRevision` and exactly one operation:

```ts
type SessionPrescriptionOperation =
  | { type: "replace"; slotId: string; exerciseKey: string; prescription: EditableTarget; reason?: string }
  | { type: "add"; afterSlotId?: string; exerciseKey: string; prescription: EditableTarget }
  | { type: "update"; slotId: string; prescription: EditableTarget }
  | { type: "reorder"; orderedSlotIds: string[] }
  | { type: "skip"; slotId: string; reason?: string }
  | { type: "remove_added"; slotId: string };
```

The response contains the new `prescription`, `prescriptionRevision`, and any memory entry needed by the newly selected exercise; it does not rehydrate current actuals.

### Transaction rules

1. Lock the block (`FOR UPDATE` in PostgreSQL; immediate transaction in SQLite).
2. Confirm it is started and not terminal.
3. Compare `expectedRevision`.
4. Parse and validate the snapshot.
5. Load actual evidence once for the affected slot/exercise.
6. Apply one pure operation.
7. Validate global invariants.
8. Update JSON and increment revision in one statement.
9. Commit and return the updated snapshot.

### Modification invariants

- A completed prescribed slot cannot be replaced, skipped, removed, or moved.
- An activity with completed sets cannot have its historical identity or earlier target rewritten.
- `Replace remaining work` creates a replacement effective activity and asks for the number of remaining sets; already-recorded original sets remain visible in History.
- An unstarted activity can be edited in place.
- Set count cannot be reduced below the number already completed.
- Warm-up remains first and cannot be removed through this flow.
- Added activities can be removed only before evidence exists.
- A duplicate effective exercise key is rejected with a route to the existing exercise.
- Reorder requests must contain every current slot exactly once.
- All display strings are trimmed and length-limited; numeric targets are finite and bounded.

Suggested server validation bounds are deliberately generous rather than prescriptive: 1–10 sets, 1–100 reps, RIR 0–10, and rest 0–900 seconds. Truthful actual logging remains allowed outside prescribed ranges where the existing actual-entry rules permit it.

## 13. Exercise search and alternatives

The first release searches a deduplicated library generated from every exercise activity in the current versioned program. This is data already loaded by the server; it does not require an exercise table or a new read endpoint.

Ordering is:

1. Explicit approved alternatives stored on the current activity.
2. Exercises used elsewhere in the current program, ranked by recent exposure when memory exists.
3. Alphabetical remainder.
4. Quiet `Skip this exercise` action.

An option displays name, usual load mode, and the last-exposure date when available. It does not display a record as a recommendation.

For a replacement, target defaults come from the slot being replaced unless the selected exercise has a more specific program prescription. For an added exercise, defaults come from its program definition; historical values seed the first actual drafts but do not become target ranges.

## 14. Lower-body warm-up and program versioning

Lower A and Lower B each receive this exact existing activity at position one:

```ts
{ key: "warmup", name: "Generic warm-up", type: "warmup", optional: false, details: { openTimer: true } }
```

There is no lower-body drill list, minimum duration, countdown, or new component.

This is a published prescription change, so it ships as a new program version rather than editing the stored old version. Deployment order matters:

1. Ship snapshot/day-program read support.
2. Seed the new immutable program version outside GET.
3. Activate it for new unmaterialized dates.
4. Leave started and historical blocks on their prior program/snapshot.
5. Reconcile any already-materialized but pristine future days only through an explicit migration or start mutation; never from GET.

Lower A/B estimated time and summary should be reviewed when the new version is authored. Do not silently change the duration unless the intended warm-up duration is known; an open timer alone does not justify inventing minutes.

## 15. Technique cues and video links

Add typed optional guidance to the prescription:

```ts
interface ExerciseGuidance {
  cues: string[]; // maximum three
  video?: {
    title: string;
    source: string;
    url: string;
    startSeconds?: number;
  };
}
```

Guidance is static, reviewed content assembled into the versioned program and frozen in the session snapshot. Keep a shared guidance map in program data so the same exercise key does not duplicate copy across blocks.

Rules:

- Zero to three short action cues.
- `Technique` appears only when cues exist and expands in place.
- `Watch` appears only for a validated `https` YouTube or `youtu.be` URL.
- The link opens a new tab with `noopener noreferrer`; there is no iframe, thumbnail request, autoplay, or third-party script.
- Button copy includes a timestamp when present, such as `Watch 0:42 ↗`.
- The accessible label includes video title and source.
- Changing cues or the canonical video requires a new program version/content review, not a live remote lookup.

## 16. History, Review, and export

All three read from the same session snapshot and provenance events.

Examples:

- `Cable row replaced chest-supported row · machine unavailable`
- `1 chest-supported row set recorded before replacement`
- `Lateral raise · added today`
- `Leg curl · skipped`

History must show the original prescribed slot and the effective performed exercise without implying both were prescribed. Added exercises are separate from adherence totals. A completed replacement can satisfy its slot; a skipped required slot cannot.

Older workouts without a snapshot use the program referenced by `days.program_id`. They must never use the globally active program.

## 17. Accessibility and copy details

- Progress segments remain `aria-hidden` visual indicators inside a textual progress label; they are not buttons.
- All new actions meet the existing 44px minimum touch target.
- `Edit` has an accessible name that includes exercise and set number.
- The memory grid uses semantic table markup only when it remains a table. The 5+ set and named-band layouts use a list, not CSS pretending to be a table.
- The active historical set is conveyed in words/ARIA as well as type weight.
- External-link meaning is present in the accessible name, not only the arrow glyph.
- Confirmation and error messages use `role=status` or the existing error notice without moving focus unexpectedly.
- No completion, record, warning, or timer state relies on color alone.
- Language remains factual: `Last workout`, `Heaviest recorded`, `Not saved`, `Workout changed`.

## 18. Migration and compatibility plan

1. Add nullable snapshot and non-null revision columns in append-only SQLite and Supabase migrations.
2. Update Drizzle schema and migration parity tests.
3. Make all historical block reads select the day’s stored program.
4. Materialize snapshots only on explicit start/write; support null for old rows indefinitely.
5. Add the new response fields without removing `baseline` immediately.
6. Convert set/activity writes to delta responses and update the client in the same release.
7. Enforce the block-detail read contract before adding memory UI.
8. Seed and activate the lower-warm-up/guidance program version only after steps 1–7 are deployed.
9. Add session modification UI after History/Review/export can render snapshot provenance.

No destructive backfill is required. Rollback can stop writing new snapshots while old snapshots remain readable; the new columns are additive.

## 19. Test strategy

### Coverage map

```text
CODE PATHS                                           USER FLOWS
[ ] snapshot creation                               [ ] Start Lower A -> same warm-up timer [E2E]
    +-- day program selected                             +-- no new drills/minimum
    +-- explicit start only                              +-- Done -> first lower exercise
    +-- old null snapshot fallback

[ ] exercise-memory projection                       [ ] Open exercise with history [E2E]
    +-- latest prior exposure                            +-- readable full set pattern
    +-- all same-exposure sets                           +-- same-number preload
    +-- current date excluded                            +-- RIR/comment blank today
    +-- lb/kg ranking
    +-- assistance minimum                            [ ] Correct just-saved set [E2E]
    +-- named band/composite suppressed                  +-- Rest -> Edit
    +-- deterministic ties                               +-- timer continues during save
                                                           +-- returns to Rest
[ ] set/activity delta writes
    +-- insert/upsert                                  [ ] Workout details modifications [E2E]
    +-- correction by id                                 +-- progress segments passive
    +-- failure keeps local draft                        +-- replace future exercise
    +-- no post-commit block read                        +-- replace remaining work
                                                           +-- add/edit/reorder/skip
[ ] prescription operations                              +-- History provenance truthful
    +-- revision match/conflict
    +-- immutable completed evidence                  [ ] Connection failures [integration]
    +-- duplicate key rejection                          +-- block Retry state
    +-- completion semantics                             +-- save values preserved
    +-- transaction rollback                             +-- no duplicate after retry

[ ] guidance validation                              [ ] Technique/Watch [E2E]
    +-- max three cues                                   +-- inline expansion
    +-- approved URL                                     +-- safe new tab
    +-- absent metadata                                  +-- one primary action remains
```

### Unit and backend tests

- Memory projection returns every set from the latest prior exposure, not the latest single set.
- A later incomplete set does not become last exposure.
- Current-day sets do not change in-session memory.
- Same-number preload preserves a prior 100/110/105 pattern.
- A missing historical set falls back to today’s preceding completed set only while untouched.
- RIR, notes, and observed details never copy into a new draft.
- User-touched drafts always win.
- Pounds and kilograms rank correctly while retaining the winning row’s original unit.
- Equal load selects higher reps, then newer date, then higher id.
- Machine assistance selects the lowest value.
- Named bands, bodyweight, no-load, and composite variation keys return no numeric record.
- Set correction keeps the exact rest timer object.
- Delta merge inserts once and replaces the same set on retry/correction.
- Every prescription operation satisfies its invariants and increments revision once.
- Stale revision returns `STALE_WORKOUT` without a write.
- A failed transaction leaves snapshot and revision unchanged.
- A day-bound plan is used instead of the active plan for old blocks.
- Guidance rejects a fourth cue, a non-HTTPS URL, and an unapproved host.

### PostgreSQL contract tests

- Block detail performs at most three warm queries.
- Query count is identical for one exercise and the maximum program library.
- Query count is identical with one historical day and a dense multi-year fixture.
- The GET emits no write statement and leaves durable tables byte-for-byte unchanged.
- Exercise-memory SQL has SQLite-equivalent semantics for dates, units, modes, and ties.
- Starting a block stores the snapshot and status atomically.
- Set/activity writes issue no post-commit hydration queries.
- Connection timeout and transaction ambiguity retain existing classification/destruction behavior.
- New migrations apply cleanly to an empty database and upgrade the previous schema.

### End-to-end tests

- Complete a set, let rest advance, edit load/note, save, and prove elapsed rest was not reset.
- Fail a correction request, verify values remain, retry, and prove there is one set row.
- Record three unequal sets in one workout; next workout shows all three and preloads them by position.
- Prove the record can come from an older workout than `Last workout` and does not preload today.
- Prove a kg record can outrank an lb row without changing its displayed unit.
- Open Workout details from Rest, modify a future exercise, and prove rest continues.
- Replace a partially recorded exercise and verify both actual evidence and replacement provenance in History/Review/export.
- Add, edit, move, and remove an unstarted added exercise.
- Attempt a stale modification from a second tab and verify the recoverable conflict UI.
- Start Lower A and Lower B and verify the existing open-timer warm-up behavior.
- Expand Technique and open Watch safely; verify no embed/autoplay and no extra filled action.
- Run phone-fit checks at the specified viewports with four sets, five sets, and a long band label.

## 20. Failure-mode table

| Code path | Realistic failure | Test | Handling | User-visible result |
| --- | --- | --- | --- | --- |
| Block memory read | Supabase connection unavailable | PostgreSQL + route test | 503/504 mapping | Retry screen |
| Memory assembly | No prior rows or partial evidence | Unit/integration | Null/empty contract | `No previous exposure recorded.` |
| Record comparison | Mixed lb/kg | Unit + PostgreSQL | Canonical ranking, original display | Correct factual record |
| Set completion | Double tap | E2E | Busy guard + unique upsert | One saved set |
| Set response | Connection lost after commit | Integration | Idempotent retry; no post-commit hydration | Draft retained; Retry |
| Rest correction | Pause write races correction | Unit/E2E | Existing serialized rest-write queue | Timer and correction both retained |
| Snapshot change | Two tabs edit order | Integration/E2E | Revision CAS | Updated workout is refetched |
| Snapshot parse | Corrupt JSON | Backend | Fail closed; no overwrite | Recoverable server error, logged |
| Replacement | Original already has evidence | Unit/E2E | Replace remaining; preserve old rows | Explicit mixed provenance |
| Program activation | Old workout opened after v2 | PostgreSQL/E2E | `days.program_id` or snapshot | Original prescription shown |
| Video metadata | Unsafe or broken URL | Validation/unit | Reject at publication; no link | Technique remains usable |

There are no intentionally silent failures. Optional guidance may be absent, but absence is valid data rather than an error.

## 21. Delivery plan and dependencies

### Phase 0 — data integrity and reliability foundation

- Add session snapshot/revision migrations and contract types.
- Select historical plans through `days.program_id`.
- Remove GET-time seeding/materialization.
- Refactor block detail to the enforced three-query projection.
- Convert set/activity mutation responses to deltas.

This phase must land first because every later feature relies on trustworthy history and predictable connection behavior.

### Phase 1 — correction and workout memory

- Add overlay state and the Rest `Edit` shortcut.
- Add exercise-memory query/assembly and client preload algorithm.
- Replace the old suggestion cue with the approved grid and single record line.

### Phase 2 — lower warm-up and guidance

- Add typed guidance data and utility row.
- Seed/activate the new program version containing lower warm-ups and approved guidance.

### Phase 3 — session modification

- Render snapshot provenance in History/Review/export first.
- Add replace/skip operations.
- Add known-exercise search and add/edit/reorder operations.
- Add conflict recovery and full E2E coverage.

### Dependency table

| Step | Primary modules | Depends on |
| --- | --- | --- |
| Data foundation | database schema, server repositories, contracts | — |
| Delta writes | API contracts, workout client | Data foundation |
| Memory | server projections, workout state, active UI | Data foundation; delta writes |
| Correction | workout state and active UI | Delta writes |
| Warm-up/guidance version | program data and publication | Data foundation |
| Provenance readers | History, Review, export | Data foundation |
| Workout modification | workout API and active UI | Provenance readers |

The work is mostly sequential because the same contracts and workout component are shared. After Phase 0, memory/correction and program guidance can be implemented in parallel, but session modification should wait until provenance readers are complete.

## 22. Implementation tasks

- [ ] **T1 (P1)** — Add the additive block snapshot/revision migrations and shared validated snapshot types.
- [ ] **T2 (P1)** — Make block/history reads use the day-bound program or stored snapshot and remove GET-time writes.
- [ ] **T3 (P1)** — Build and enforce the three-query block-detail projection in SQLite and PostgreSQL.
- [ ] **T4 (P1)** — Change set/activity writes to return committed deltas and merge those deltas client-side.
- [ ] **T5 (P1)** — Add bulk previous-exposure and record projection with unit/mode/variation rules.
- [ ] **T6 (P1)** — Implement same-set preload precedence and preserve untouched/touched draft behavior.
- [ ] **T7 (P1)** — Consolidate workout overlays and add correction-from-Rest with an uninterrupted timer.
- [ ] **T8 (P2)** — Replace the suggestion cue with the responsive memory grid and single record line.
- [ ] **T9 (P2)** — Add static guidance types, validation, and the Technique/Watch utility row.
- [ ] **T10 (P2)** — Publish the new program version with the existing warm-up activity in Lower A/B.
- [ ] **T11 (P1)** — Render session provenance consistently in History, Review, and export.
- [ ] **T12 (P1)** — Add revisioned session-prescription operations and validation.
- [ ] **T13 (P2)** — Extend Workout details with change/add/edit/reorder/skip flows.
- [ ] **T14 (P1)** — Add backend, PostgreSQL, migration, and E2E coverage from the test map.

## 23. Acceptance gate

The design is ready to ship only when all of these are true:

- A correction returns to the state that opened it and does not change rest time.
- Last workout and the historical record can come from different dates and are labeled distinctly.
- The record is correct across lb/kg, assistance, ties, edits, and missing data without stored summary state.
- Each untouched set preloads from the same-numbered prior set; RIR and notes remain blank.
- Active-set phone layout remains usable without a new card language, horizontal overflow, or second filled action.
- Progress remains passive and Workout details is the single first-release modification entry.
- Session changes never mutate the program and never rewrite completed evidence.
- History, Review, and export all agree about prescribed, replaced, added, and skipped work.
- Lower workouts reuse the exact existing warm-up timer.
- Technique content is static and video navigation is deliberate and safe.
- Block GET is read-only, cardinality-independent, and at or below three PostgreSQL statements.
- Set/activity saves do not rehydrate the block after commit.
- Both SQLite and PostgreSQL suites, typecheck, and the focused phone E2E suite pass.

## 24. Final recommendation

Implement the features in the phased order above. The tempting shortcut is to add the UI first and hang exercise changes off the current active program. That would make the experience look complete while silently corrupting historical meaning. The snapshot and read-path work are not infrastructure for its own sake; they are the minimum foundation required for `Last workout`, lower-program versioning, and session substitutions to remain truthful.

For the record specifically, keep it query-derived. The database is small, the existing history index is adequate, the projection adds no new round trip, and delta write responses ensure the aggregate is not rerun on every saved set. A stored maximum would be faster only in a way the app does not currently need, while making ordinary corrections substantially harder to keep correct.
