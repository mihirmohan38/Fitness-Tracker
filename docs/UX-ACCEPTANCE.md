# Training Log v1 — UX acceptance

**Status:** Implementation and QA checklist, 2026-09-07  
**Scope:** The approved local app. Test observed behavior; these unchecked boxes are requirements, not evidence that a test has passed.  
**Sources:** `UX-SPEC.md`, `PROGRAM-BLOCK-1.md`, `PRODUCT-DESIGN.md`, and `../DESIGN.md`.

Use a clean local database for the first journey. Test at a narrow phone width (375px), a normal phone width (390–430px), and desktop. At least one phone check must include the on-screen keyboard. Record failures with the screen, action, actual result, and expected result. Backend changes should remain within the existing app and database.

## Today and preview

- [ ] Seeded Monday shows Upper A, handstand, and flexibility as three independent required blocks, with warm-up inside Upper A. Upper A has eight activities; its day-level handstand and flexibility are not duplicated inside the workout.
- [ ] Every day, including Wednesday, Sunday, and Saturday, includes required flexibility with `16 holds · About 12 min`. Optional work never increases the required-work denominator.
- [ ] Within five seconds of opening Today, the date, calibration week, next block, and its primary action are apparent. Later, optional, and completed work remain findable without competing primary actions.
- [ ] An always-visible Sunday–Saturday week strip replaces the old date disclosure. Each day has a 44px target, date/focus accessible name, selected state, and separate Today marker. Previous/next stop at six-week program boundaries; selecting a day preserves its query and Start/preview behavior. The primary Start remains visible at 390×844.
- [ ] One tap on Start/Continue opens the active block directly. Card-body activation opens the concise preview without starting the block. Both work by keyboard and have distinct accessible names; preview can be closed without a state change.
- [ ] Later blocks have direct Start/Continue actions. An unfinished workout or handstand block does not prevent starting flexibility.
- [ ] After Upper A finishes, Today retains its result and promotes the next pending required block. Flexibility remains unperformed. Complete, In progress, Partial, Skipped, and Replaced use visible words; the all-complete state is truthful.

## Upper A and set entry

- [ ] Start Upper A begins its generic warm-up timer without another Start tap. Done warming up records the elapsed duration and opens high pulls; no invented warm-up drills or minimum duration appear.
- [ ] The ordered activity list stays accessible with one exercise expanded. Bench is activity 4 of 8. A collapsed completed exercise retains a concise actual result; an upcoming one retains its target.
- [ ] Every expanded exercise distinguishes target, starting reference, previous exposure, and editable actuals. First-exposure actual fields are blank; `Last time: no data` is honest. Targets are never input placeholders or silently logged values.
- [ ] Load mode defaults sensibly per exercise. Added weight, external weight, bodyweight, named band, and no-load cases show only relevant controls. `thick green band` stays a description; +20 lb remains added weight, not total bodyweight.
- [ ] A normal set can be entered with load, unit, reps, RIR, and Complete set. Numeric keyboards and decimal load entry work. A unilateral set exposes one load and explicitly labeled left and right results.
- [ ] Next-set load, unit, and reps copy forward as editable suggestions only into untouched fields. RIR and Comment remain blank. Editing an earlier set does not overwrite entered later values.
- [ ] Blank required results or invalid numbers cannot be completed; an inline error preserves the entered values. Missing RIR is allowed and later listed as missing evidence. Prescription ranges remain guidance and do not reject a truthful out-of-range actual result.
- [ ] Completing a set saves once, gives immediate pending/confirmed feedback, and starts rest only on successful completion. Rapid double taps do not add a second entry. Failure leaves the entry visible with Retry.
- [ ] Set completion never collapses the focused exercise or unexpectedly shifts the next input. With the keyboard open, the current fields and completion control remain reachable; sticky controls do not obscure them.
- [ ] Completed sets can be corrected without duplicating the set or restarting rest. Extra sets and optional exercise details/notes are accessible but do not interrupt ordinary logging.
- [ ] lb and kg retain their original values and units through save, reopening, History, and export. Changing the unit does not silently reinterpret a saved value.
- [ ] Visible lb/kg buttons expose their pressed state and convert only the editable current load using 1 kg = 2.2046226218 lb, one-decimal display, and stable repeated roundtrips. Blank stays blank. Provenance remains intact.
- [ ] Add comment is quiet and closed by default. Comment opens inline, hides without clearing, persists on Complete/correction, and existing text can be edited. Complete set stays above the fold while the comment is closed.

## Rest timer

- [ ] Rest starts after completing a set and remains a compact usable tray. Display the prescribed target if present; otherwise show elapsed rest with `Rest target not specified`. Do not invent a training prescription.
- [ ] `Start next set` visibly ends rest and records the measured elapsed time against the prior set. Editing fields is still possible while rest runs. Time until the next set is completed is never recorded as actual rest.
- [ ] `+30 sec` affects the current timer only. Target expiry announces once and never completes a set. Actual elapsed rest can exceed the target; if rest is not ended explicitly, the missing measurement remains `Not recorded`.
- [ ] Dismiss hides the tray without stopping it, and a compact control restores it. Returning from a backgrounded screen reconciles time from timestamps. Correcting a completed set does not reset a running rest timer.

## Finish and return later

- [ ] Finish workout first opens a concise review. It distinguishes unfinished activities/sets from missing RIR/rest. Each missing detail identifies its exercise/set and offers a direct route back to correct it.
- [ ] Unfinished prescribed work can finish only as Partial. All prescribed work can finish Complete with missing calibration details after review. Checking the last set alone never finalizes the block.
- [ ] Back to Today leaves work In progress. Continue opens the existing entries directly. Explicit finish returns to Today with the saved state and no celebration or coaching message.

## Flexibility

- [ ] Start Flexibility begins Pancake’s 30-second hold immediately. Round 1 visits Pancake, Pigeon left, Pigeon right, Wall quad left, Wall quad right, Chest, Lat, Wall angel; round 2 repeats that full order.
- [ ] Every hold lasts 30 seconds, with 15 seconds rest/prep only between holds; each next hold auto-starts. At 45 seconds the first cycle ends; at 6 minutes round 2 begins; at 11:45 (705 seconds) the last hold ends and the uninterrupted routine completes, without final prep.
- [ ] Hold/rest phase, movement, side where applicable, round, position out of 16, and next movement are unambiguous. Prep shows the upcoming side; the final hold has no next hold. Position is not mislabeled as completed count after a skip.
- [ ] Pause freezes either phase and its remaining time. Resume continues without a reset; Pause/Resume stays in the same reachable position. Timestamp-based transitions remain correct when callbacks are delayed; paused time never advances phases.
- [ ] Previous/Restart do not double-count a hold. Skip leaves an unperformed hold unperformed and begins prep. A routine with any skipped/unperformed hold cannot become Complete simply because its sequence ended.
- [ ] Finish early shows the completed count and requires a deliberate `Finish as partial` action. Back to Today pauses, saves, and retains In progress; Continue opens the saved phase paused and requires explicit Resume. Browser Back, route exit, hidden, and pagehide also pause; returning or reloading never counts away time or auto-resumes. Completing all sixteen holds returns to Today with Flexibility complete; no prep follows the final hold.
- [ ] Optional discomfort note applies to the routine, without per-hold prompts. Timer operation does not depend on sound, vibration, or frequent taps.

## Other activities, History, Program, and Review

- [ ] Run/class/handstand forms label prescribed and actual duration separately. Tuesday exposes six fast/recovery rounds and the prescribed symptom check-in timings without marking future check-ins complete.
- [ ] Friday’s sport replacement records sport, actual duration, and note, preserving the run prescription. Today, History, and Review say `Run replaced by padel` (or the selected sport), rather than claiming a run occurred.
- [ ] History has a helpful empty state and opens logged days with the prescription and actuals, units, missing values, notes, and block states intact. Corrections appear in both History and Review.
- [ ] Program is read-only, shows the version and Sunday–Saturday prescriptions, and agrees with Today’s seven-day flexibility requirement. A skipped lower session does not advance Lower A/Lower B alternation.
- [ ] Review names the selected Sunday–Saturday dates and permits week selection. Required, optional, partial, skipped, replaced, unlogged, and upcoming work are not conflated. Missing data is `Not recorded`, never an invented zero.
- [ ] The logged Monday, later flexibility, Tuesday check-ins, and Friday replacement can be traced from Review to the recorded evidence. Target vs actual, RIR, measured rest, symptoms, and notes remain readable on a phone without a horizontal table.
- [ ] Export week produces valid JSON for the displayed date range, including prescription and actuals with original units, block states, and notes. The result or error is visible and preserves the selected week. Empty weeks have an explicit empty state.

## Accessibility, copy, and scope

- [ ] Primary targets are at least 44px, preferably 48–52px during training. Phone layouts have no horizontal scrolling or squeezed input labels. Sticky controls respect safe-area insets and enlarged text; desktop remains readable without stretching set entry edge to edge.
- [ ] Every control has a visible or accessible label, keyboard focus is visible, focus order follows the screen, and dialogs return focus on close. State is understandable without color, and text/controls meet WCAG AA contrast.
- [ ] Timer phase/completion announcements occur once per transition, not once per second. Reduced-motion settings suppress positional animation while retaining feedback. Orientation changes do not erase current values or reset timers.
- [ ] Copy uses direct actions such as Start Upper A, Complete set, Finish as partial, and Export week. Errors explain the failed action and next step. No motivational hype, failure judgment, unexplained abbreviations, or claimed coaching insight appears.
- [ ] Completion requires observable saved work; a clean-looking UI never hides required prescriptions, units, sides, missing data, active timer phase, or incomplete states.
- [ ] The implementation stays one local app and one SQLite database. No auth, offline/sync/recovery subsystem, AI, program builder, gamification, integrations, speculative analytics, or new backend services were introduced to meet this checklist.

## Review findings that must not be rationalized away

The earlier design contained four concrete problems: mandatory preview could add a needless tap before every session; manual flexibility transitions required repeated phone handling during holds; the set-table sketch could become unusable at phone width; and stopping rest at the next set’s completion would falsely include lifting time. The resolved interactions and checks above address those problems. Simple visuals are acceptable only if these interactions remain complete and honest.
