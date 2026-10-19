# Training Log v1 — product experience specification

**Status:** Implementation specification; experience decisions resolved  
**Design test:** Can Mihir open the app, understand the next action in under five seconds, and record a set without recalling the program from memory?

## 1. The product’s mental model

The app has only three levels:

1. **Today** — the blocks prescribed for this date.
2. **Block** — a workout, run, skill session, class, or flexibility routine.
3. **Entry** — a set, timed activity, check-in, or completion.

The interface should use these ideas consistently. It should not expose database language, coaching language, or a generic habit system.

## 2. Navigation

The persistent navigation contains four destinations:

- **Today** — do the work
- **History** — inspect what happened
- **Program** — read the current plan
- **Review** — prepare the weekly evidence

There is no dashboard and no settings destination in the first build. During an active workout, the focused working screen replaces normal bottom navigation; its quiet header retains the route back to Today.

## 3. Today

### Job

Answer `What do I do now?` before showing totals or history.

### Mobile layout, top to bottom

1. **Date line and focus** — `Monday, Sep 7`, a concise scheduled focus such as `Upper`, `Lower`, `Speed`, `Run/Sport`, or `Recovery`, and `Week 1 of 6 · Calibration`. The focus comes from the scheduled primary block, even after that block is completed.
2. **Training week** — always-visible Sunday–Saturday day buttons with short focus labels, a selected state, a distinct Today marker, and bounded previous/next week controls.
3. **Day progress** — plain text such as `1 of 3 required blocks complete` plus a slim vertical rail.
4. **Do now** — one emphasized card for the next main block.
5. **Later today** — handstand when prescribed and flexibility on all seven days.
6. **Optional** — clearly separated; never counted as incomplete.
7. **Completed** — collapsed summaries at the bottom.

### Main card

Example:

```text
UPPER A
About 60 min · 8 activities
High pulls, weighted pull-ups, bench, rows…

[ Start Upper A ]
```

The warm-up is inside this workout. It is not another daily checkbox.

`Start Upper A` begins the active workout immediately, including its warm-up timer. `Continue Upper A` resumes it directly. Tapping the card body opens the concise preview without changing block state. These are separate keyboard-focusable actions with separate accessible names; do not nest a button inside a clickable button. A quiet `Preview` cue makes the card-body behavior discoverable. Later blocks also have their own Start/Continue action so flexibility can be done at any time without first finishing handstand or another active block.

### Ordering

- The main training block comes first.
- `Later today` work follows.
- Optional work is last.
- A started block becomes the main card with `Continue`.
- Completed Upper A leaves handstand and flexibility pending; its finish action never completes the day.
- With all required work complete, show `All required blocks complete` and the completed summaries. Partial, skipped, and replaced states remain explicit instead of masquerading as completion.
- The app does not invent an hour-by-hour schedule.

### Daily states

- `Not started`
- `In progress`
- `Complete`
- `Partial`
- `Skipped`
- `Replaced`

State is shown in words, not only color.

### Deliberate omissions

No streak, readiness score, motivational quote, calorie estimate, weekly chart, or `you are falling behind` language appears on Today.

### Small-control revision: units, comment, and training week

The September 7 screenshots expose hidden actions, not a need for more decoration. Replace the load dropdown with two visible choices and the browser-style date disclosure with a seven-day working strip. Keep the existing paper `#F6F8FB`, ink `#142033`, blue `#1769E0`, quiet `#EAF0F6`, and line `#DCE3EC` tokens; retain the current sans-serif controls and tabular timer/load numerals. Align content left, use 4px/8px spacing, and keep every day/unit target at least 44px.

```text
Monday, Sep 7                 Upper · Week 1
[‹]             Sep 6–12                 [›]
 Sun   Mon   Tue   Wed   Thu   Fri   Sat
  6    [7]    8     9    10    11    12
Lower Upper Speed Rest Upper Run   Box
       Today
0 of 3 complete
Do now: Upper A                     [Start]

Weighted pull-up · Set 1 of 3
3–5 reps · Target RIR 1–2
Plan start · 15–20 lb range
Load                         [lb | kg]
[−]               15               [+]
Reps / RIR controls
Add comment
[Complete set]

Comment (opened only by request or existing text)
[Smooth reps; left shoulder felt tight      ]
Hide comment
[Complete set]
```

Gym-context critique: seven full day names and full focus titles would crowd a 390px screen. Use three-letter weekdays and short focus words, with full dates/focus in accessible names. The strip is a navigator, not a second dashboard: no extra totals, swipes, calendar grid, or third-party date picker. Selected day gets a blue outlined/filled state; the actual current date has a separate visible Today marker and `aria-current=date`. Previous/next week retain the selected weekday. Previous navigation stops at the program start; next navigation continues while the program remains active, including after its nominal duration. At larger text sizes the day layout may wrap instead of clipping.

Unit buttons use `aria-pressed` and convert the editable load with 1 kg = 2.2046226218 lb, rounded to one decimal without trailing `.0`. A blank load remains blank. Keep a small original-amount anchor inside the existing draft so repeated toggles do not compound rounding; typing/stepping the load replaces that anchor. Never rewrite prior saved history or change its provenance label. Save only the visible chosen value/unit through the existing endpoint.

The active set's singular Comment is quiet and closed by default; opening it adds one inline textarea. Existing text opens for editing, hiding never clears it, and saving/correcting uses the existing set details. A comment is not copied to the next set. The closed state must preserve an unobscured Complete set action at 390×844; the deliberately opened textarea may scroll. Extensive session details stay in their drawer.

## 4. Block preview

### Job

Let Mihir confirm the session and equipment without turning the preview into a second workout screen.

### Contents

- block name and rough duration
- ordered activity list
- short setup notes
- previous completion date
- one primary `Start` action
- `Continue` replaces Start for an existing in-progress block; returning from preview does not start a timer
- `Skip` and `Replace` only in a secondary menu

For a set-based workout, each activity line shows the target in one compact sentence. It does not show editable boxes until the workout begins.

## 5. Workout execution revision — active set and rest

**Approved revision, 2026-09-07.** This replaces the former accordion and stacked set forms. The workout has two dominant working modes: **Active set** and **Rest**. A quiet header retains the workout name, elapsed session time, and overall progress. One `Workout details` drawer holds navigation, history, load mode/unit changes, notes, corrections, extra sets, and early finish.

### Design plan and tokens

- Palette: paper `#F6F8FB`, ink `#142033`, action `#1769E0`, timing `#965000`, line `#DCE3EC`, complete `#087F5B`.
- Type: existing Avenir Next / Segoe UI body; SFMono-Regular / Menlo for editable values and timer. Exercise name 26–32px, values 36–44px, rest timer 96–120px at phone width.
- Layout: one 680px maximum working column. At 390×844 the current exercise, prescription, values, and completion action fit without scrolling when the keyboard is closed. The main action stays in the same lower-screen position across states; the page can grow for enlarged text.
- Controls: minimum 44px, preferred 52–60px. Reps and RIR step by 1; load steps by 2.5 lb or 1 kg. Tapping the number opens direct numeric editing and preserves typed decimals. The visible lb/kg toggle converts the editable load to preserve its physical amount; existing saved history is unchanged until an explicit correction is saved.
- Distinctive element: the current set becomes a single training instrument; after completion, the rest timer takes approximately half the viewport. Existing daily progress rail remains on Today.

### State sketches

```text
ACTIVE SET — 390×844                 REST — same screen
┌───────────────────────────┐       ┌───────────────────────────┐
│ ‹  Upper B         12:04   │       │ ‹  Upper B         12:38   │
│ • • ◉ ○ ○   Workout details│       │ • • ◉ ○ ○   Workout details│
│                           │       │ ✓ Incline DB, set 1 saved │
│ Incline dumbbell press    │       │                           │
│ Set 1 of 3                │       │           Rest            │
│ 6–10 reps · Target RIR —   │       │                           │
│ Suggested from Sep 3      │       │          02:00            │
│                           │       │                           │
│ Load                 lb   │       │      Pause     +30 sec    │
│ [ − ]      30       [ + ] │       │                           │
│ Reps                      │       │ Next: Incline DB          │
│ [ − ]      10       [ + ] │       │ Set 2 of 3                │
│ RIR (reps in reserve)      │       │                           │
│ [ − ]       —       [ + ] │       │                           │
│                           │       │                           │
│ [     Complete set 1    ] │       │ [     Start next set    ] │
└───────────────────────────┘       └───────────────────────────┘
```

The numbers and prior date in this sketch are illustrative, not a record of performed training. Generated state diagrams: [`active-workout-wireframe`](diagrams/active-workout-wireframe.svg), [`mobile-ui-wireframes`](diagrams/mobile-ui-wireframes.svg), and [`training-user-flow`](diagrams/training-user-flow.svg). Their Mermaid sources and editable scenes live beside the renders.

### Critique against the gym context

The screenshot's problem is task priority: saved work, repeated target copy, and all future set forms consume the screen before the current action. Reducing gaps would preserve that problem. The revision therefore removes previous/future forms from the working surface and presents one current set. The full order remains one tap away, preserving deliberate out-of-order training without crowding the active state.

A prefilled number could be mistaken for logged work, so a concise source cue says `Suggested from [date]`, `Plan start`, `Carried from set N`, or `No baseline yet`. Only `Complete set N` creates a recorded set. Unknown loads remain blank. An explicit programming range such as +15–20 lb starts at its lower bound as an editable `Plan start`; the full range remains visible and is never labeled historical. Without historic rep actuals, the prescribed lower bound is labeled `Planned reps`. Actual RIR starts blank for every new set.

Two-minute rest is the user's explicit default timer preference, not a new training recommendation. Overtime remains visible and never starts an exercise. The next action names its purpose and shows the exact exercise/set above it, avoiding a rushed tap into the wrong movement. Large touch controls and one primary action reduce precision demands with sweaty hands. Secondary details may scroll; the common action does not require opening them.

### Active set behavior

- First working set uses the latest completed exact-exercise actual before the selected day, then an explicit sourced baseline/reference, then blanks. When no historical reps exist, use the prescribed lower bound as an explicitly planned value. Target RIR never becomes an actual suggestion.
- The next set carries the current exercise's load, unit, band, and reps/side results as editable, unrecorded values. Actual RIR starts blank for each new set. It never overwrites a later set already edited by the user.
- Numeric load/band fields are required only for their load mode. Bodyweight and no-load modes require no fake numerical weight.
- Each completed working set saves once, then immediately enters rest. Corrections preserve the original set and do not restart rest.
- The completed exercise is removed from the main surface. The next exercise is not focused until the user explicitly ends rest with its next action.
- Warm-up and non-set activities retain their purpose-built form, with only the current activity in the working surface.
- Navigation, previous exposures, corrections, extra sets, load-mode changes, notes, and early finish live in one lightweight drawer. They do not become extra main-screen cards.

## 6. Dominant rest state

- Every newly completed working set starts at `02:00`, including the last prescribed set of an exercise and the final set of the workout.
- `+30 sec` adds 30 seconds to the current deadline on every tap; it never resets elapsed rest.
- At zero, the timer shows `Overtime +00:01` and continues upward. Nothing advances automatically.
- Pause freezes remaining/overtime and measured active rest. Resume continues without resetting either. Timestamp-based arithmetic remains correct when the browser is backgrounded or callbacks are delayed.
- The primary action is `Start next set` within the exercise; `Start next exercise` after its required sets; or `Review workout` after the final exercise. Exact next exercise/set context is visible above the button.
- That explicit action records measured rest against the just-completed set, then changes focus. The terminal Review action also ends and records the final rest.
- The drawer permits `End rest without recording`; this is an explicit escape hatch and leaves rest unknown.
- Workout elapsed time stays visible but secondary. There is no sticky mini-timer competing with a form wall and no automatic progression.

## 7. Finishing a workout

Tapping `Review workout` after final rest, or `Review and finish` from the details drawer, opens a short review, not a celebration screen.

```text
Upper A · 58 min
7 of 8 activities complete

Needs attention
- Bench set 3 is missing RIR
- Accessory slot was not completed

[ Return to workout ]
[ Finish as partial ]
```

If everything is complete, the primary action is `Finish Upper A`. The result returns to Today, where the next later block becomes prominent.

Missing RIR or rest is missing evidence, not proof that prescribed work was unperformed. Distinguish `Missing details` from `Unfinished work`: all prescribed work may finish Complete with missing calibration details; unfinished work requires `Finish as partial`. Each missing-detail item names its exercise/set and returns directly to that row for correction. Finishing is a deliberate final action after this summary, never a side effect of checking the last set. Returning to Today without finishing preserves the in-progress state.

## 8. Flexibility player

### Structure

Flexibility is required all seven days. The routine is two complete consecutive rounds of the eight holds in `PROGRAM-BLOCK-1.md`; it does not repeat each stretch twice before moving on. Each hold lasts 30 seconds, with 15 seconds rest/prep only between holds. Starting from Today or preview starts the first hold immediately. Each subsequent hold auto-starts when prep ends. Sixteen holds and fifteen prep intervals take 705 seconds (11:45, about 12 minutes) excluding pauses. No prep follows the final hold.

### Screen

```text
FLEXIBILITY                  2 of 16
Round 1 of 2 · HOLD

Pigeon stretch
LEFT

00:30

Next: Pigeon stretch · right

[ Pause ]
Previous / Restart / Skip in secondary controls
```

### Behavior

- A running hold or prep can pause; Resume continues the remaining phase time. The main Pause/Resume target stays in the same location.
- At hold end, mark that hold complete and display `REST / PREP · 00:15` with the upcoming movement and side. At zero, show the next hold and start its 30-second countdown automatically. The final hold ends the block immediately when all sixteen holds were performed; there is no final prep interval.
- Show phase, round, position, side where relevant, and next hold throughout. Position (`5 of 16`) is not a completed-hold count if anything was skipped.
- Previous and Restart never add another completed hold. Skip leaves an unperformed hold skipped, begins its 15-second prep, and prevents the routine from being marked Complete. A previously skipped hold can count only if its full hold is later performed.
- A brand-new routine starts immediately. Opening an existing routine from Today shows its saved phase paused, without a new preview; only an explicit Resume starts its countdown.
- `Finish early` opens a concise confirmation showing the completed count; confirm records Partial and returns to Today. Back to Today freezes the player immediately, waits for its saved pause, then navigates while keeping the block In progress.
- Browser Back, route exit, document hidden, and pagehide use the same idempotent pause-and-save path. Returning to the page or making it visible never resumes automatically. Paused and away time never complete a hold or prep phase; workout rest timers retain their separate wall-clock behavior.
- On open, a saved timer still marked running is conservatively restored paused from its last saved remaining time and completed/skipped holds. Its old deadline is not evidence of completed stretching, so there is no elapsed-time catch-up.
- Saves use the existing activity endpoint, one client-side queue, and small keepalive requests. An abrupt process/tab closure racing an in-flight save is best-effort and can lose the most recent unsaved seconds; restoration still cannot fabricate completed holds from time away. No background service, offline/sync system, or retry machinery is added.
- A phase change is visible and announced once to assistive technology. Sound or vibration, if present, is supplemental and cannot be required to understand the timer.
- One optional discomfort note is available for the whole routine; v1 does not request notes after every stretch.

## 9. Running, sport, classes, and handstand

These use short purpose-built forms rather than pretending they are weight-training exercises.

### Easy run

- prescribed duration
- actual duration
- optional distance
- effort from 1–10
- optional note

### Tuesday intervals

- warm-up duration
- six rounds shown as checkable rows
- fast-minute completion
- recovery completion
- overall effort
- knee check-ins shown at the appropriate later times

### Sport replacement

The Friday run offers `Replace with sport`. The form asks for sport, duration, and note. History says `Run replaced by padel`, preserving the prescription and the actual activity.

### Boxing or handstand class

- completion
- prescribed duration shown separately from blank actual duration
- optional note

## 10. History

History is a reverse-chronological list of days. Each row shows the date, block states, and workout duration when present.

Opening a day shows the exact prescription and actual entries. An exercise name links to its previous exposures. v1 does not need charts; a clear table is more useful during calibration.

An empty History says `No training logged yet` and offers Today. Missing values are `Not recorded`, not zero. Complete, Partial, Skipped, and Replaced remain readable at both day and block level. Saved corrections are reflected in History and Review.

## 11. Program

Program is read-only in the first build. It shows Block 1, its version label, the current week, the Sunday–Saturday schedule, and exact prescriptions.

There is no generic program builder. Updating the plan initially means updating the seed program with the Fitness project’s approved revision.

## 12. Weekly review

Review is evidence, not coaching.

### First view

- date range and program week
- required blocks: complete, partial, skipped, replaced
- list of sessions
- missing calibration fields
- symptom notes
- `Export JSON`

Show the selected Sunday–Saturday dates explicitly and allow another week to be selected. A current week distinguishes upcoming work from missed or skipped work. Required completion counts exclude optional blocks and show replacements separately. An empty week says `No training logged for this week` while still showing its prescription. Export covers the displayed week and provides a clear success or failure result without losing the selected range.

### Exercise detail

| Exercise | Target | Actual | RIR | Rest | Notes |
|---|---|---|---|---|---|
| Bench press | 3 × 4–6 @ 1–2 | 140 lb: 6, 6, 5 | 1, 1, 2 | 120s, 132s | — |

No recommendation, red/green judgment, or automatic progressive-overload label appears.

## 13. Calibration mode

For weeks 1 and 2:

- show `Calibration week 1 of 2`
- call planned loads `starting references`
- leave actual fields blank when no historical evidence or explicit baseline exists; otherwise distinguish editable suggestions from saved actuals
- show RIR prominently
- flag missing RIR only when finishing
- suppress personal-record language

Calibration is a data-collection phase, not a separate product mode with different navigation.

## 14. Tap and attention budget

- Today to active block: one tap on Start/Continue; card body opens preview intentionally.
- Normal set: adjust the suggested/current load, reps, and RIR, then complete. Subsequent sets carry current-exercise values as suggestions.
- Marking a set complete deliberately changes the working surface to the dominant rest state; no scroll jump is needed to find the next action.
- The next input should remain near the user’s thumb.
- Optional notes stay collapsed.
- No important action is hidden behind a horizontal swipe.

## 15. Copy style

Use `Start Upper A`, `Done warming up`, `Complete set`, `Finish as partial`, `Replace with sport`, and `Export week`.

Avoid `Crush it`, `You failed to complete`, `Optimal load`, `AI recommendation`, and `Perfect workout`.

## 16. Resolved decisions and implementation gate

Flexibility is required all seven days. Start/Continue begins immediately and card-body activation opens preview. Flexibility uses two complete consecutive rounds of eight 30-second holds with 15-second rest/prep and automatic progression, about 12 minutes total.

Visual simplicity must not remove prescriptions, sides, units, phase labels, or pending/partial states. Keep the one-app, one-database backend. Verify the finite checklist in [`UX-ACCEPTANCE.md`](UX-ACCEPTANCE.md); do not add auth, offline/sync/recovery infrastructure, AI, a program builder, gamification, or speculative analytics to satisfy it.
