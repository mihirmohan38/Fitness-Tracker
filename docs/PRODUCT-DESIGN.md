# Training Log v1 — product and technical design

**Status:** Implementation specification with resolved UX decisions  
**Date:** 2026-09-07  
**Implementation direction:** Build the approved local experience; use [`UX-ACCEPTANCE.md`](UX-ACCEPTANCE.md) for the finite UX verification gate.

## 1. Product in one sentence

Training Log tells Mihir what training is prescribed today, makes it fast to record what actually happened, and produces a clean weekly evidence package for review in the Fitness project.

The application itself does not coach, recommend, or change the plan.

## 2. Product promise

**Open the app and immediately know what to do next.**

That promise is more important than dashboards, customization, or a clever architecture.

## 3. V1 decisions

- One user.
- Local web app and local SQLite database.
- No AI in the app.
- No automatic progressive overload.
- No generic program builder.
- No wearable or third-party integrations.
- No social features, streaks, readiness scores, or gamification.
- Warm-up is a generic timer inside the relevant workout.
- The first two weeks are calibration and data collection.
- The Fitness project reviews the exported data weekly.
- Flexibility is required all seven days, independently of the main workout.
- Today’s Start/Continue button opens the active block immediately; the card body opens a concise preview.
- Flexibility runs two complete rounds of eight holds: 30 seconds holding, then 15 seconds rest/prep, with automatic progression (about 12 minutes).
- Visuals may be simple; seamless interaction and a simple backend are requirements.

## 4. The loop

```text
Approved plan
    ↓
Today tells Mihir what to do
    ↓
Mihir records actual work
    ↓
Weekly report / JSON export
    ↓
Review in the Fitness project
    ↓
Human-approved plan update
```

There is no “brain” inside v1 beyond applying the written schedule and displaying prior entries.

## 5. Scope

### Included

- Today screen with required, later, optional, and completed blocks
- upper, lower, running, sport, skill, class, warm-up, and flexibility logging
- set, rep, load, unit, band, RIR, rest, duration, quality, and note capture where relevant
- lb and kg without losing the originally entered unit
- named assistance such as `thick green band`
- previous performance beside the current prescription
- rest timer after a completed set
- the approved sixteen-hold flexibility player
- History, read-only Program, and Weekly Review
- JSON export and a small read API for the Fitness project
- real Block 1 seed data

### Excluded

- recommendations or progression decisions
- form analysis or injury diagnosis
- nutrition or general habit tracking
- charts that do not help weekly review
- arbitrary exercise/program creation UI
- hosting work until the local experience is approved

“Daily tracker” means the prescribed training day, not every health behavior.

## 6. Product model

The user-facing model has three levels:

```text
Today
└── Block: Upper A, Handstand, Flexibility, Run, Boxing…
    └── Entry: set, timer, interval, check-in, or completion
```

Blocks are independently complete. Finishing Upper A does not claim that later flexibility is done.

Each block is required, optional, or a replacement such as padel replacing Friday’s run.

The detailed interaction rules live in [`UX-SPEC.md`](UX-SPEC.md). The transcribed plan lives in [`PROGRAM-BLOCK-1.md`](PROGRAM-BLOCK-1.md).

## 7. Primary experience

### Today

Today leads with one next action. It then shows later work, optional work, and completed work. Every pending block has a direct Start/Continue action; its card body opens a concise preview. Flexibility is required every day. The main workout’s warm-up is not a separate daily checkbox.

### Active workout

The full exercise list stays visible, but only the current exercise is expanded. Its prescription, prior result, actual-entry fields, and set checkboxes sit together. Completing a set starts a small sticky rest bar without blocking the workout.

### Flexibility

One hold fills the screen. The side, round, phase, and next hold are clear. Starting the block begins the first hold immediately. Between 30-second holds, 15 seconds rest/prep precedes the next automatic hold start. Two complete rounds contain sixteen holds and fifteen prep intervals: 705 seconds (about 12 minutes). No prep follows the final hold; Pause remains available throughout.

### Weekly review

The review shows prescription versus actual, missing calibration fields, substitutions, symptoms, and notes. It exports data but gives no advice.

## 8. Information architecture

Four destinations:

1. Today
2. History
3. Program
4. Review

The active workout temporarily replaces normal navigation with workout controls.

## 9. UI diagrams

| Diagram | Purpose | Preview | Editable file |
|---|---|---|---|
| Core screen map | Relationships among Today, workout, flexibility, Program, and Review | [`mobile-ui-wireframes.png`](diagrams/mobile-ui-wireframes.png) | [`mobile-ui-wireframes.excalidraw`](diagrams/mobile-ui-wireframes.excalidraw) |
| Today anatomy | Exact hierarchy of the mobile Today screen | [`today-screen-wireframe.png`](diagrams/today-screen-wireframe.png) | [`today-screen-wireframe.excalidraw`](diagrams/today-screen-wireframe.excalidraw) |
| Workout anatomy | Exact hierarchy of active workout and set entry | [`active-workout-wireframe.png`](diagrams/active-workout-wireframe.png) | [`active-workout-wireframe.excalidraw`](diagrams/active-workout-wireframe.excalidraw) |
| Flexibility anatomy | Exact hierarchy of the hold player | [`flexibility-wireframe.png`](diagrams/flexibility-wireframe.png) | [`flexibility-wireframe.excalidraw`](diagrams/flexibility-wireframe.excalidraw) |
| Daily flow | How work moves from Today to weekly review | [`training-user-flow.png`](diagrams/training-user-flow.png) | [`training-user-flow.excalidraw`](diagrams/training-user-flow.excalidraw) |
| Simple system | The complete v1 technical architecture | [`system-data-flow.png`](diagrams/system-data-flow.png) | [`system-data-flow.excalidraw`](diagrams/system-data-flow.excalidraw) |

Mermaid files are the text sources. Excalidraw files can be edited visually at excalidraw.com.

The updated Mermaid sources and this specification take precedence over older rendered previews. Regenerate the affected visual diagrams before treating those previews as current interaction specifications.

## 10. Data captured

### Normal set

- exercise key and set number
- prescribed reps and RIR, retained from the plan
- actual load and original unit
- actual reps and RIR
- actual rest
- optional note

### Variations

- unilateral: shared load plus left and right reps
- assistance: named band or machine assistance
- timed: duration
- jump: reps plus optional distance and quality
- skill: variation, band, contact height, or quality as relevant

### Other activities

- warm-up duration
- run or interval completion, duration, effort, and optional distance
- sport replacement type and duration
- handstand or class duration and completion
- flexibility holds completed and total duration
- symptom check-in timing, severity, and note

## 11. Simple data design

The plan is stored as one versioned JSON document. Logs are stored in five small tables.

### `programs`

- `id`, `name`, `version`, `starts_on`, `plan_json`, `active`

### `days`

- `id`, `date`, `program_id`, `note`

### `blocks`

- `id`, `day_id`, `block_key`, `status`, `replacement`, `started_at`, `completed_at`, `note`

### `sets`

- `id`, `block_id`, `exercise_key`, `set_number`
- `load_mode`, `load_value`, `load_unit`, `band_label`
- `reps`, `left_reps`, `right_reps`, `rir`, `rest_seconds`
- `details_json`, `completed_at`

### `activities`

- `id`, `block_id`, `activity_key`, `status`, `duration_seconds`, `details_json`, `completed_at`

This is intentionally not a generic fitness data platform. Type-specific details stay in JSON until real use proves that a dedicated column is useful.

## 12. Simple architecture

```text
Mobile or desktop browser
          ↓
One Next.js application
          ↓
One SQLite database
```

The same Next.js application serves pages, saves logs, and exposes the read API. Its route handlers read and write SQLite directly through Drizzle.

## 13. Small API

- `GET /api/today?date=YYYY-MM-DD`
- `POST /api/blocks/:id`
- `POST /api/sets`
- `POST /api/activities`
- `GET /api/history`
- `GET /api/reports/weekly?from=YYYY-MM-DD&to=YYYY-MM-DD`
- `GET /api/export`

Program-writing endpoints are not part of v1.

## 14. Timer behavior

- Completing a set starts the prescribed rest timer.
- The rest bar does not block data entry.
- `Start next set` ends rest and records its elapsed time. Time until the next set is completed must not be called actual rest because it includes lifting time; an unended timer leaves actual rest unknown.
- Flexibility starts with the first 30-second hold, then alternates holds with 15-second rest/prep periods automatically for two complete rounds.
- The final hold ends the routine at 705 seconds; there is no final prep interval. Pause/Resume and Finish early are available without navigating away.
- Warm-up is an open timer with `Done warming up`.
- The timer uses an end timestamp so it remains correct when the phone screen turns off.

## 15. Units and assistance

- Store the number and unit exactly as entered.
- Convert only for report comparisons; never replace the original value.
- Remember the last unit used per exercise.
- Support bodyweight, added weight, external weight, machine assistance, named band, and no load.
- Never convert a colored band into kilograms unless Mihir supplies a verified value.

## 16. Calibration

Weeks 1 and 2:

- show a quiet calibration label
- call planned loads starting references
- leave actual inputs blank
- collect RIR and rest
- show missing calibration fields before finishing
- make no progression recommendation

## 17. Visual direction

The app should feel like a clean training clipboard combined with a precise interval timer.

- mobile-first and high contrast
- large touch targets
- minimal decoration
- blue for action, green for confirmed completion, amber for an active timer, red only for destructive actions or symptoms
- tabular numerals for sets, reps, loads, and time
- calm factual language

The reusable visual rules live in [`../DESIGN.md`](../DESIGN.md).

## 18. Acceptance criteria

### Today

- A seeded day shows the correct plan.
- Flexibility is a required block on all seven days.
- Start/Continue begins the selected block immediately; card-body activation previews it without starting it.
- The next main action is understandable in under five seconds.
- Required, later, optional, completed, skipped, and replaced work are clear.
- Warm-up is inside its relevant workout.

### Workout

- Prescription and actual inputs are visible together.
- A normal set supports load, unit, reps, RIR, and completion.
- Completing a set starts the rest bar.
- Rest ends explicitly at `Start next set`; actual rest is never inferred from the next set’s completion time.
- The next set copies load and unit but not reps or RIR.
- Named bands and left/right reps work.
- A workout can finish complete or partial.

### Flexibility

- Sixteen approved holds appear in the approved order.
- The side is obvious.
- Two full rounds alternate 30-second holds and 15-second rest/prep; the next hold auto-starts.
- Pause freezes the current phase; Resume continues its remaining time.
- Finishing early records partial completion.
- Skipped holds remain visibly unperformed and cannot yield a complete routine.

### Review

- History retains what was prescribed and what was performed.
- Friday sport replacement is explicit.
- Weekly Review and JSON export contain actuals, RIR, rest, symptoms, and notes.
- The app produces no coaching recommendation.

## 19. Local QA gate

After implementation:

1. Start from a clean SQLite database.
2. Complete Monday Upper A from Today through finish.
3. Complete flexibility later.
4. Record a named band and both lb and kg entries.
5. Complete Tuesday intervals and symptom check-ins.
6. Replace Friday’s run with padel.
7. Confirm History and Weekly Review match the logged entries.
8. Export the week as JSON.
9. Run automated tests and manually test phone and desktop sizes.

## 20. Build plan

Implementation ownership:

1. One lead agent sets up the simple app and owns integration.
2. One product/UI agent builds Today, active workout, and flexibility from the approved experience spec.
3. One data/test agent builds SQLite, seed data, API endpoints, and automated acceptance tests.
4. The lead agent launches the app locally and performs browser QA against this document.

Use the highest reasoning level for the lead and product interaction work. Use a strong but cheaper agent for bounded data and test implementation. The goal is not maximum parallelism; it is a coherent product.

## 21. Resolved experience decisions

1. Flexibility is required all seven days, including recovery and class days.
2. Start/Continue begins the block immediately; tapping the card body opens its concise preview.
3. Flexibility is two complete consecutive rounds of the eight approved holds, with 30 seconds per hold followed by 15 seconds rest/prep and automatic progression. Expected duration is about 12 minutes.

The screen-by-screen implementation checks are in [`UX-ACCEPTANCE.md`](UX-ACCEPTANCE.md).
