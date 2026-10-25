# Day workout overrides and current-set prefill — technical design

**Status:** Implementation contract
**Companion:** `DAY-WORKOUT-OVERRIDES-PRD.md`

## 1. Architecture

Keep four facts distinct:

```text
versioned program template
        ↓ resolve for date
day workout prescription (optional one-date override)
        ↓ start
frozen session prescription
        ↓ execute
sets and activities
```

The program remains the source of the default calendar and the workout library. A day prescription freezes one date’s block slots only after an explicit day-edit mutation. The existing session prescription continues to freeze exercises for an individual workout. Sets and activities remain actual evidence.

Do not expand `week_adjustments` into a generic scheduler. Its bijective future-bundle mapping and Undo contract are intentionally different.

## 2. Shared contracts

Add the following conceptual contracts to `src/lib/contracts.ts`; exact field ordering is not significant.

```ts
type DayWorkoutProvenance =
  | { kind: "prescribed" }
  | { kind: "added"; changedAt: string }
  | {
      kind: "replacement";
      replacedBlockKey: string;
      replacedBlockName: string;
      changedAt: string;
    };

interface DayWorkoutSlot {
  slotId: string;
  original: PlanBlockSnapshot | null;
  effective: PlanBlockSnapshot;
  countsTowardRequired: boolean;
  provenance: DayWorkoutProvenance;
}

interface DayPrescriptionChange {
  type: "replace" | "add" | "remove_added" | "restore";
  slotId: string;
  changedAt: string;
  previousBlock?: PlanBlockSnapshot;
}

interface DayWorkoutPrescription {
  schemaVersion: 1;
  sourceProgram: { id: string; version: string };
  date: string;
  slots: DayWorkoutSlot[];
  changes: DayPrescriptionChange[];
}

type DayWorkoutOperation =
  | { type: "replace"; slotId: string; workoutKey: string }
  | { type: "add"; workoutKey: string }
  | { type: "remove_added"; slotId: string }
  | { type: "restore"; slotId: string };

interface DayWorkoutMutationInput {
  expectedRevision: number;
  operation: DayWorkoutOperation;
}
```

Use a local structural `PlanBlockSnapshot` contract rather than importing from the data module into client contracts. It contains the current `PlanBlock` fields and activities.

Extend `TodayResponse` with:

```ts
dayWorkoutPrescription: DayWorkoutPrescription | null;
dayWorkoutRevision: number;
workoutLibrary: WorkoutLibraryEntry[];
```

`WorkoutLibraryEntry` contains the complete template required by the server but the Today client only needs `key`, `name`, `kind`, `estimatedMinutes`, and `summary`. Prefer returning metadata in Today and resolving the authoritative full template server-side during mutation.

Expose slot provenance on `TrainingBlock` so Today and History can render it without reconstructing a story in the client:

```ts
daySlotId: string;
dayProvenance: DayWorkoutProvenance;
```

Defaults for an unmodified date are `daySlotId = block.key` and `{ kind: "prescribed" }`.

## 3. Workout-library resolver

Add a pure `programWorkoutLibrary(plan)` helper next to the session prescription resolver or in a focused day-prescription module.

1. Flatten `plan.schedule` and `plan.lowerVariants`.
2. Keep `kind` in `strength | running | skill`.
3. De-duplicate by stable block key.
4. Validate that duplicate keys have identical definitions; malformed program data fails closed.
5. Sort by kind rank (`strength`, `running`, `skill`) and name.

The mutation accepts only keys in this library. The client never submits an arbitrary block body.

## 4. Persistence

### SQLite

Add migration `drizzle/0003_day_workout_prescription.sql`:

```sql
ALTER TABLE days ADD COLUMN workout_prescription_json TEXT;
ALTER TABLE days ADD COLUMN workout_prescription_revision INTEGER NOT NULL DEFAULT 0
  CHECK (workout_prescription_revision >= 0);
```

Add matching fields to `src/db/schema.ts`.

### Postgres

Add an append-only Supabase migration with:

```sql
alter table public.days
  add column if not exists workout_prescription_json jsonb,
  add column if not exists workout_prescription_revision integer not null default 0;

alter table public.days
  add constraint days_workout_prescription_revision_nonnegative
  check (workout_prescription_revision >= 0);
```

Drop the named constraint first if needed to keep isolated migration tests repeatable.

No block-table migration is required in v1. Active workout keys must be unique per day, matching the existing `(day_id, block_key)` invariant. Adding a duplicate effective workout is rejected.

## 5. Day-prescription resolver

Add a focused shared server module, preferably `src/lib/server/day-prescription.ts`, containing pure validation and transformation logic used by both repositories.

### Create snapshot

`createDayWorkoutPrescription(plan, date, resolvedBlocks)` clones every resolved block into a prescribed slot:

- `slotId = block.key`;
- `original = block`;
- `effective = block`;
- `countsTowardRequired = block.required`;
- `provenance = prescribed`.

The resolved input includes week-adjustment results and the concrete Lower A/B identity. It therefore captures what the date actually displayed when edited.

### Replace

- Target slot must exist, be prescribed/replacement, be category `main`, and be pristine.
- Chosen key must exist in the workout library and not already be active on the date.
- Clone the chosen template but inherit the target slot’s `category` and `required` values.
- Keep `original` unchanged across multiple untouched replacements.
- Set replacement provenance to the original planned block identity, not merely the immediately previous choice.
- Preserve the slot id so display position and required semantics remain stable.

### Add

- Chosen key must not already be active.
- Clone the chosen template with `category = optional` and `required = false`.
- Create `slotId = added:<uuid>` and `countsTowardRequired = false`.
- Append after prescribed slots.

### Remove added

- Slot provenance must be `added` and its effective block must be pristine.
- Remove the slot. Do not retain a hidden or skipped workout.

### Restore

- Slot must have replacement provenance and a non-null original.
- The effective replacement must be pristine.
- Restore the original clone and prescribed provenance.

Every operation appends a change record and returns a schema-validated snapshot. Cap slots at 60 and change history at a reasonable defensive maximum. Invalid stored snapshots fail closed and are never overwritten by a reconstructed default.

If an operation leaves every slot with prescribed provenance—because the final addition was removed or the final replacement was restored—the repository persists `NULL` instead of the otherwise-empty active snapshot while still incrementing the day revision. This releases the date back to week adjustment and avoids retaining a second schedule authority that no longer changes behavior.

## 6. Repository projection

Create a single resolver used by reads and mutations:

```ts
resolvedDaySlots(plan, date, weekMapping, storedDayPrescription?)
```

- Without a stored prescription, return the existing resolved program blocks and prescribed provenance.
- With a stored prescription, return its active slots exactly; do not re-resolve against a newer program or week mapping.
- Existing block rows are joined by effective `blockKey`.
- Virtual block ids remain `${date}_${blockKey}`.
- A stored session prescription remains authoritative for that block’s internal exercise prescription.

Update block lookup/freezing so an added or replacement workout can resolve from the day snapshot even when that block is not normally scheduled on the weekday. `findPlanBlock` must not require the default calendar when a valid stored day slot exists.

History and exports use the stored day snapshot to report original/effective provenance. Existing evidence stays attached to the performed date and block row.

## 7. Mutation transaction

Add equivalent functions to SQLite and Postgres repositories:

```ts
mutateDayWorkouts(date, input): TodayResponse
```

Transaction steps:

1. Validate ISO date, active/stored program bounds, and authoritative Chicago today; reject past dates.
2. Materialize/lock the day row from an explicit mutation.
3. Read the stored revision and compare `expectedRevision`; otherwise throw `StaleDayError`.
4. Resolve the current concrete program day and create a day snapshot if one does not exist.
5. Validate the target block is pristine using the same strict evidence definition as week adjustment, additionally treating a frozen session prescription as evidence/identity lock.
6. Apply the pure operation using the authoritative workout library.
7. Reconcile only affected pristine block rows:
   - delete the prior effective row when replacing/restoring/removing, if materialized;
   - insert the new effective row for replacement/addition only when needed by the existing materialization strategy;
   - never delete a row with evidence.
8. Compare-and-swap update `workout_prescription_json` and increment the revision.
9. Commit, then return authoritative Today.

Postgres uses `SELECT ... FOR UPDATE` plus revision-guarded update. SQLite uses an immediate transaction plus revision-guarded update. No mutation is retried automatically after an uncertain response.

Add `StaleDayError` to the shared API error classifier with stable code `STALE_DAY` and HTTP 409.

Week adjustment treats any non-null day prescription as an unavailable `day_edited` date. Its read model exposes that reason, and its mutation transaction locks the affected day rows and rejects swap/undo if either has an active prescription. This check must occur in both SQLite and Postgres so a future day edit cannot be reinterpreted by a later bundle swap.

## 8. API

Add mutation-only route:

```text
PATCH /api/days/[date]/workouts
```

The route:

- parses `dayWorkoutMutationSchema`;
- calls `runtime-training-data.mutateDayWorkouts`;
- returns a complete `TodayResponse`;
- uses the existing API error envelope.

Do not add a GET. Today already contains the prescription, revision, and library. Therefore the GET inventory and query-budget registry do not gain a new route.

## 9. Read-path constraints

`GET /api/today` remains read-only.

- SQLite must not materialize a day or prescription.
- Postgres query count must remain within the existing ceiling of three statements.
- Fetch day prescription columns in the existing day/projection query.
- Derive the workout library in memory from the already fetched program JSON.
- Do not query per slot or library entry.

`GET /api/blocks/[id]` remains within its current three-query ceiling. Its context query must include the stored day prescription needed to resolve an override.

## 10. Client design

Add a focused `DayWorkoutEditor` component owned by Today.

- It receives date, blocks/slot provenance, revision, and workout-library metadata.
- It uses one modal at a time: action/picker followed by review for replacement.
- The Today component owns the mutation latch and replaces its complete `TodayResponse` with the response after success.
- On `STALE_DAY`, reload Today, close destructive confirmation, and show the required stale copy.
- Do not optimistically rewrite workout rows before the server responds.

Entry points:

- `Change workout` inside the untouched main workout preview.
- `Restore planned workout` in the replacement preview.
- `Remove added workout` in an added workout preview.
- One `Add workout` secondary action after the rail.

Hide/disable actions according to server-returned state, but rely on server validation for authority.

## 11. Current-set prefill implementation

Keep `preloadDraft` as the single policy boundary. Change its precedence to:

```ts
if (existing?.done || existing?.touched) return existing;
if (previous?.done) return carryDraft(previous, setNumber - 1);
if (sameNumberHistoricalSetIsCompatible) return historicalDraft;
return planBaseline;
```

This is sufficient for both flows:

- Immediately after save, `WorkoutEditor.saveSet` calls `preloadDraft` for the following draft with the saved set as `previous`.
- After reload, `initialDrafts` encounters the persisted completed actual before the next position and supplies it as `previous`.

Retain the existing current-exercise/load-mode compatibility rules for historical set 1. `carryDraft` continues to clear observations and identifiers. Update its source label to remain factual (`Carried from set N`).

When a completed set is corrected, never silently replace a touched or completed following draft. Preserve the existing explicit `Use for next set` offer if values differ.

## 12. Tests

### Pure/client

- Initial untouched drafts still show the old workout’s positional pattern before any current set is completed.
- Completed current set 1 beats historical set 2 for untouched set 2.
- Touched or completed set 2 beats the carry.
- Carry clears RIR, notes, timed/quality fields, ids, and completion.
- Incompatible historical load modes do not seed set 1.
- Reload reconstruction uses a persisted set 1 for set 2.

### SQLite backend

- Workout library de-duplicates and includes the intended kinds/Lower variants only.
- Add on recovery day, replace on strength day, remove, and restore.
- Required totals stay stable on replacement and unchanged on addition.
- Date-bound blocks remain unchanged.
- Duplicate workout, past date, invalid key, non-main replacement, and evidenced target are rejected.
- Stale revision returns conflict without partial writes.
- Added/replaced block can start and freeze its session prescription.
- History and export preserve day provenance.
- Migration upgrade preserves existing days and defaults revision to zero.

### Postgres

- Clean-schema and upgrade-path migration coverage.
- SQLite parity for add/replace/remove/restore, evidence locks, and stale revision.
- Today and Block Detail retain fixed query counts at small and maximum cardinality.
- Read-only assertions include the new day columns.

### End to end

At 390×844 and desktop:

1. Recovery day → Add workout → choose Upper A → confirm → start.
2. Lower day → Change workout → choose Upper B → review → confirm → restore before start.
3. Added workout → remove before start.
4. Started workout no longer exposes destructive day actions.
5. Keyboard navigation and 200% reflow keep picker and confirmation actions reachable.
6. Complete set 1 with a changed load/reps → after Rest, set 2 reflects set 1 and leaves RIR/notes blank.

## 13. Verification and rollout

Before handoff:

1. Run focused client and backend tests.
2. Run `pnpm typecheck` and `pnpm lint`.
3. Run isolated `pnpm test:postgres`; a skip is not verification.
4. Run the focused Playwright flows at phone and desktop sizes.
5. Run `git diff --check` and inspect the diff for database files, screenshots, build output, secrets, or unrelated changes.

Production rollout requires the append-only Supabase migration before deploying code that reads/writes the new day columns. Do not run production migrations or mutate production workout data as part of development.
