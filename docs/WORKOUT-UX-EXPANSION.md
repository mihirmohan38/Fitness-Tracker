# Workout execution UX expansion

**Status:** Product and interaction proposal for approval
**Scope:** In-progress workouts only; no implementation in this document

Implementation design: [`WORKOUT-EXECUTION-ENHANCEMENTS-TDD.md`](WORKOUT-EXECUTION-ENHANCEMENTS-TDD.md)

## Outcome

The workout screen stays a focused instrument: one exercise, one set, and one primary action. The new capabilities enter through contextual secondary actions instead of adding permanent panels to the active-set screen.

The proposed hierarchy is:

1. Current set and `Complete set`
2. One-line evidence from the previous comparable workout
3. Quiet utilities: `Technique`, `Watch`, and `Change exercise`
4. Workout-wide editing inside `Workout details`

## 1. Correct a completed set without losing the rest timer

### Recommended interaction

Immediately after a set is saved, the confirmation line in Rest becomes actionable:

`✓ Weighted pull-up · set 2 saved`  `Edit`

`Edit` opens a focused correction sheet containing the same load, reps, RIR, and comment controls used for entry. The live rest timer collapses to a compact line at the top of the sheet and continues running. `Save changes` returns to the full Rest state at the same elapsed time.

The existing route through `Workout details → Recorded sets` remains available for correcting any older set. The just-completed set gets the shortcut because that is when errors are most likely to be noticed.

### Rules

- Correction updates the existing set ID; it never creates a new set.
- Correction never resets, pauses, or ends rest.
- The next set is not rewritten if the user has already touched it.
- If the corrected load is changed before the next set has been touched, offer a small explicit action: `Use for next set`. Do not silently rewrite it.
- Unsaved corrections survive a failed request in the open sheet.
- Closing with edits asks `Discard changes?`; closing an untouched sheet is immediate.

### Why this is preferable

A global Undo action is ambiguous once several fields can change. A swipe gesture is too hidden for a sweaty, one-handed context. A visible `Edit` beside the saved confirmation is fast, discoverable, and does not disturb the timer.

## 2. Memory across workouts

### Recommended interaction

Replace the single “last logged set” baseline with a previous-exposure snapshot for the same exercise. Directly below the prescription, show an always-visible compact grid with the last workout’s load, reps, and RIR for each set. No `Details` disclosure is needed.

Under the grid, show one factual record:

`Heaviest recorded · 155 lb × 3 · Aug 10`

The grid explains today’s preloaded values; the record supplies longer-term context. Neither is coaching.

### Preload policy

- Set 1 starts from set 1 of the latest comparable exposure.
- Set 2 starts from prior set 2, and so on. This preserves deliberate load changes across sets instead of flattening the previous workout into one value.
- If no matching prior set exists, fall back to carrying today’s just-completed set into the next untouched set.
- A user-edited draft always wins over any memory source.
- Match by stable exercise identity and load mode. A machine-assistance entry must not preload as added weight; a named band must remain a named band.
- RIR is shown from history but starts blank because it is an observation to record, not a prescribed value.
- Notes are never copied into a new set.

### “Max weight” correction

Show only `Heaviest recorded`: the greatest load recorded for the exercise at any rep count, with reps and date. Do not add a rep-range-specific record until the backend can support it simply and reliably. The preload still comes from the same-numbered set in the last workout, not from the heaviest record.

Do not create a `Best workout` or `Max session` score yet. Comparing whole sessions requires an arbitrary choice among volume, load, reps, RIR, rest, technique, and set completion. The app can truthfully identify a heaviest set; it cannot truthfully collapse the entire workout into one maximum without an approved definition.

Record labels must follow the load mode. Use `Heaviest recorded` for external or added weight, `Least assistance recorded` for comparable machine assistance, and no numeric “best” for named bands unless the bands have an explicitly verified ordering.

### Empty and stale states

- No history: `No previous exposure recorded.`
- Different rep range: `Last time was 3–5 reps` remains visible; no claim that it is directly comparable.
- Long gap: show the date plainly. Do not invent a deload or recommendation.

## 3. Change, add, or edit exercises during a workout

### Recommended interaction model

There are two entry points:

- `Change exercise` beside the current exercise utilities for the urgent “machine unavailable” case.
- `Workout details` for changing order, adding an exercise, or editing a future exercise.

For the smallest first implementation, use only the existing `Workout details` entry point beside the progress bar. The progress bar remains a read-only progress indicator; its narrow segments should not acquire a hidden tap behavior. Inside the existing drawer, add `Change`/`More` actions to exercise rows and `+ Add exercise` after the list. A direct `Change exercise` shortcut on Active Set can be considered only after real use shows the drawer route is too slow.

### Change exercise

The first sheet offers:

1. Approved alternatives from the program, when available.
2. `Choose another exercise` search.
3. `Skip this exercise` as a quiet, explicit action.

After selection, show a compact confirmation with sets, rep range, load mode, and rest. Default scope is `This workout only`. Changing the durable program belongs in Program editing and should not be smuggled into the live workout.

The replacement keeps provenance:

`Cable row replaced chest-supported row · machine unavailable`

This is important for History and weekly review; it must not pretend the prescribed exercise happened.

### Add exercise

`+ Add exercise` sits after the ordered list in Workout details. The flow is:

`Search or recent exercises → set count → rep/time target → load mode → Add to workout`

Defaults should come from the exercise’s most recent exposure when known. Added exercises are marked `Added today` and do not alter the approved program.

### Edit exercise

For any unstarted or added exercise, a `More` action can change set count, reps/time, rest target, or order. Once a set has been recorded, identity and completed-set evidence remain immutable; the user may edit future sets or replace the remaining exercise, but the app preserves what already happened.

### Data-model consequence

This requires a session-level activity override rather than mutating the versioned program JSON. Store ordered overrides on the workout block: added activity, replacement mapping, skipped activity, and per-session prescription overrides. Historical rendering must read the frozen session prescription/overrides, not reinterpret the workout through the latest active program.

## 4. Lower-body warm-up

Lower A and Lower B should begin with the exact same generic open-timer activity already used by Upper A and Upper B:

- `Generic warm-up`
- `Open timer`
- elapsed timer
- one primary action: `Done warming up`

No drills, checklist, sequence, minimum duration, or lower-specific timer behavior should be added. This is a program-data change only: add the existing warm-up activity to the beginning of both lower blocks and reuse the current `ActivityForm` warm-up state unchanged.

## 5. Exercise videos and technique cues

### Placement

Add a quiet utility row below the prescription/evidence line:

`Technique`  `Watch 0:42 ↗`  `Change exercise`

`Technique` expands no more than three short cues in place. `Watch` opens the exact approved YouTube video in a new tab at an optional timestamp; it never autoplays or embeds a distracting video inside the set screen.

### Content rules

- Cues are exercise-specific and coach-approved, not generated live.
- Use action language: `Keep elbows 30–45° from your torso`, not vague warnings such as `Don’t flare`.
- Three cues maximum on the active screen. Longer explanations belong behind `More detail`.
- Every video stores title, channel/source, URL, and optional start time.
- Links are curated, stable records. Do not use a live YouTube search result as the button target.
- Different variations may need different cues and videos.
- No diagnostic, injury-treatment, or personalized coaching claims appear in this layer.

## Proposed screen states

### Active set

```text
Weighted pull-up
Set 1 of 3
3–5 reps · target RIR 1–2
────────────────────────────
Last time · Sep 7
             SET 1     SET 2     SET 3
Load         +20 lb    +25 lb    +20 lb
Reps         5         4         4
RIR          2         1         1
Heaviest recorded   155 lb × 3   Aug 10
────────────────────────────
LOAD        REPS        RIR
−  20  +    −  5  +     −  —  +

ADD COMMENT
[       COMPLETE SET 1       ]
```

### Rest after save

```text
✓ Weighted pull-up · set 1 saved        Edit

Rest.
01:42
[ Pause ]                         [ +30 sec ]

Next
Weighted pull-up · set 2 of 3
[          START NEXT SET          ]
```

### Correction sheet

```text
Rest running · 01:37
────────────────────────────
Edit weighted pull-up · set 1
Load  +20 lb       Reps 5       RIR 2
Comment …

[          SAVE CHANGES            ]
```

## Acceptance criteria

- A just-completed set can be corrected in two taps from Rest.
- The timer continues accurately during correction and is not restarted by save.
- The previous comparable workout’s full set pattern is visible and can seed untouched drafts.
- Each new set is preloaded from the same-numbered set in the prior workout, so changing loads across sets is preserved.
- Heaviest recorded is presented as history, never as an automatic target.
- A current exercise can be replaced without leaving the workout.
- Add/edit/reorder actions remain out of the normal set-entry path.
- Session changes preserve prescribed-versus-performed provenance in History and Review.
- Lower sessions reuse the existing generic warm-up timer without new drills or UI.
- Technique cues are visible without leaving; videos require a deliberate external-link tap.
- None of the additions introduce a second filled primary action on Active Set or Rest.

## Suggested delivery order after approval

1. Expose completed-set correction directly from Rest.
2. Upgrade previous-exposure data and set-position preload behavior.
3. Add lower-body warm-up to a new versioned program.
4. Add static technique/video metadata and the quiet utility row.
5. Add session-level exercise replacement, then added exercises and ordering.

The exercise-editing work comes last because it has the widest data and history implications. Building its UI before the session-level prescription model is trustworthy would create misleading records.
