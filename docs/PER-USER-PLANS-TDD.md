# Per-user training plans: technical design

Status: implemented on `feat/per-user-plans`; queue plans on `feat/queue-plans`. Last updated: 2026-12-11.

## Goal

Let each profile run its own training plan, saved at runtime, with its own
days, workouts, week-swap rules and rotations. Block 1 keeps working exactly
as before for the profile that has it. This builds on
[MULTI-USER-TDD.md](MULTI-USER-TDD.md) and is the prerequisite for an MCP
server that lets a person's AI client write their plan.

The plan format is specified in [PLAN-FORMAT.md](PLAN-FORMAT.md).

## Non-goals

- An in-app plan editor.
- Plan progression, coaching, or generated plan changes.
- Rewriting the Block 1 data or its stored programs.
- Per-profile settings other than what a plan carries.

## Current state

- There is one plan, Block 1, defined in `src/data/block-1.ts` and published
  by an operator (`pnpm db:publish:production`).
- Its scheduling rules are hard-wired. `blockOneMovementPolicy` lists which
  workout keys move in a week swap. The only rotation is Lower A / Lower B on
  Sunday, and queries count `block_key in ('lower_a','lower_b')` to pick one.
- `profile:invite` copies Block 1 into every new profile.
- "Today" is `America/Chicago` for everyone, and several pages compute it in
  the browser.
- A profile with no active plan gets `503 SERVICE_UNAVAILABLE`.

## Decisions

### 1. Rules move into the plan, with Block 1 defaults for stored plans

A plan now carries `movement` (which workouts move in a week swap, per
weekday), `rotations` (workouts that take turns on a weekday) and
`pinnedVariants`. Both repositories read these through helpers in
`src/lib/week-schedule.ts` (`movableDates`, `planRotations`,
`rotationForDay`, `rotationVariantBefore`, `allMovableKeys`).

A plan without `movement` or `rotations` gets Block 1's rules. The validator
always writes both fields, even when empty, so a new plan never falls back.

Why: stored Block 1 programs, days and week swaps are read unchanged, so no
data migration is needed and no existing test had to change.

### 2. One rotation per weekday, generalised from Lower A / Lower B

A rotation has 2–8 variants. On a date it is on variant
*n mod (number of variants)*, where *n* counts that rotation's workouts
completed on earlier dates. That is the Lower A / Lower B rule with more than
two variants. The weekday's schedule lists the first variant as a stand-in.

Why: it covers A/B and A/B/C splits with the rule the existing user already
knows. The position comes from history, so there is no counter to store or
repair, and it is read in one set-based query. One rotation per weekday keeps
"which workout is today" unambiguous.

### 3. Plans stay immutable; a revision is a new id

Saving an `id` that is already saved with the same content makes it active
again. Different content under that `id` is refused with
`409 PLAN_CONFLICT`. Ids are unique per profile.

Why: stored days point at the plan they were trained under, and the evidence
must always be read with that prescription. This is the rule
`db:publish:production` already followed.

### 4. Untouched future days follow the new plan; recorded days keep theirs

`publishProgram` releases stored days that belong to another plan and have
nothing recorded: no status change, set, activity, note, in-workout change or
one-day edit. Only days on or after the release cut-off are released: the later
of the new plan's `startsOn` and today, where today is taken in whichever of
the previously active plan's and the new plan's time zones is further ahead
(`releaseCutoff`). Releasing deletes the day and its blocks, so the day is
rebuilt from the new plan. Every other stored day keeps its plan. Week swaps
are keyed by plan id, so the old plan's swaps do not carry over.

In PostgreSQL the candidate days and their blocks are locked (`for update`) in
their own statements before the "nothing recorded" check runs in a following
statement. A start, set, note or day edit takes a lock on the same rows (and an
insert of a set or block takes a key-share lock through its foreign key), so a
concurrent change either commits first and is seen by the check, or waits
until the publish commits.

A day kept on another plan can share a week with days on the plan being shown.
The week schedule marks such a date `other_plan` (not swappable), and a swap or
undo that touches it is refused. A date with no stored day before the active
plan's `startsOn` returns `404 BEFORE_PROGRAM_START`, shown as "Plan not
started" rather than an error.

Why: a week swap stores future days before anything is done on them.
Without release, those days would keep showing the old plan.
Recorded days are evidence and are never rewritten.

### 5. New profiles start with no plan

`profile:invite` creates only the profile. Reads for a profile with no plan
throw `NoActiveProgramError`, returned as `404 NO_PROGRAM`, and Today, Review
and Program show a "No plan yet" state instead of an error.
`pnpm profile:publish-plan <email> --block-1` still gives someone Block 1.

Why: Block 1 is one person's program. Copying it gave everyone else a plan
that was wrong for them, plus a revision to make before first use.

### 6. The time zone lives on the plan

A plan has an optional `timezone` (IANA name, default `America/Chicago`).
`planToday(plan)` gives today's date for every server rule: past-date edits,
swaps, and the release cut-off. Pages get the plan's zone from the server
through `requestTimeZone()` and `getPlanTimeZone` (one read-only query); the
browser takes today from its own clock in that zone.
A stored zone the runtime does not know falls back to Chicago.

Why: the plan is the only per-profile data that already exists and is saved
through a validated path, so this needs no schema change. Block 1 has no zone
and keeps Chicago.

### 7. Plans are edited through the API only

Plans are saved with `POST /api/program` (the signed-in profile) or
`pnpm profile:publish-plan <email> <plan.json>` (an operator). Both call
`publishProgram`, which runs `validatePlan` first. There is no in-app editor.

Why: plans are written by a person with an AI assistant. A JSON format with a
strict validator and precise messages is the smallest useful surface. The MCP
server wraps `publishProgram` as `save_plan`; see [MCP-TDD.md](MCP-TDD.md).

### 8. A queue is a plan style, not a separate feature

A plan may list `queue`: 1–12 workouts with no fixed weekday, in order. A
date shows, in this order of precedence: the queue workouts it already holds
(any stored block or one-day edit with a queue key, whatever its status); for
a date before today, none; otherwise the workout not done for longest,
counted from `complete` workouts on earlier dates (never-done first in list
order, then oldest most recent completion, ties by list order). That is
`queueDayFor` / `nextQueueWorkout` in `src/lib/week-schedule.ts`, used by both
repositories through `resolvedBlocksForDate` and `queueWeekDay`. The format is
in [PLAN-FORMAT.md](PLAN-FORMAT.md#queue-plans).

Why a plan style: everything else a person does with a day (start, log, skip,
change or add a workout, History, Review, export, MCP) already works on "the
workouts a date resolves to". Making the queue one more way to resolve a date
reuses all of it; a separate "queue" feature beside the plan would need its own
storage, its own reads and its own interaction with plan revisions. A plan
with a queue may still fix workouts to weekdays through `schedule`, so a daily
routine or a weekly class keeps working. It cannot have `movement`,
`rotations` or `pinnedVariants`: a queue already takes turns, and there are
no fixed training days to swap.

Why longest since done, rather than a pointer that advances: it needs no
stored position, so there is nothing to repair. Choosing a different workout
on a day (a one-day edit) and completing it is reflected automatically, and
it is read in the same set-based queries as rotation history (no new
statements; `$.queue[*].key` sits beside `$.rotations[*].variants[*].key`).
Completions are matched by key across plans, so keys carry over a revision.

Why an untrained past day is empty rather than missed: the person chose a
queue because they do not know which days they train. A day without training
is a rest day, so Today, History and Review show nothing for it and count
nothing. Today shows the next-up workout and counts it as any not-started
workout; a later date previews it on Today but the week strip shows it as
`Open` and Review leaves it out, so it is never counted twice. Once a queue
workout is done, the day is done: it holds that workout and no further queue
workout appears.

To keep "a stored queue workout fixes the day" safe, a queue workout row is
stored only when it is acted on: materializing another block of the day
(starting the fixed Mobility) does not store the next-up workout, and a
one-day edit keeps a chosen queue workout in the edit until it is started.
Otherwise a restore, or starting Mobility, would pin a workout to a day on
which it was never trained and show it as not started afterwards.

The week schedule marks every day of a queue plan `queue_plan` (not
swappable), adds `queue: { status, blocks }` to each day, and `adjustWeek`
refuses a queue plan with a 400. Today offers no Adjust week for it.

### 9. SQLite keeps parity with PostgreSQL

`publishProgram`, `getTodayDate` and the plan-driven rules exist in both
`training-data.ts` and `production-data.ts`. The same scenarios run against
both.

Why: local development and most tests use SQLite. Plan behaviour does not
depend on profiles, so unlike decision 7 of the multi-user design it is not a
hosted-only concern.

## Tests

- `tests/backend/plan-validation.test.ts`: normalisation, rotation
  arithmetic, Block 1's built-in rules, and rejection of structural, movement,
  rotation, pin and size problems; activities the workout screen would refuse;
  the start-every-workout backstop (`unstartableWorkouts`); a key that moves on
  one day and is fixed on another; variant keys shared between rotations or
  mixed kinds; `baseline` accepted and regenerated; flexibility holds,
  `details.rounds` and nesting depth; the release cut-off across time zones;
  and the one-entry-per-key defence in `resolvedBlocksForDate`.
- `tests/fixtures/custom-plan-scenarios.ts`, run by
  `tests/backend/custom-plan.test.ts` (SQLite) and
  `tests/postgres/custom-plan.test.ts`: a plan runs on its own days; a
  three-way rotation advances on completion and wraps; swaps follow
  `movement`; a revision keeps recorded days and releases untouched ones;
  every workout, including each rotation variant, can be started; a fixed
  rotation day shows the same variant on Today and in the week; a revision
  that starts later keeps earlier days and reports `BEFORE_PROGRAM_START`; a
  day on another plan cannot be swapped or undone; a plan read back from the
  app can be saved under a new id.
- `tests/postgres/custom-plan.test.ts` also covers plans stored as a JSON
  object, profile isolation and `NO_PROGRAM`, `getPlanTimeZone` and
  `getTodayDate` (time zone, one query each), re-saving a plan stored as a string scalar or object in any key
  order, and a publish that waits for a concurrent workout start.
- `tests/backend/program-route.test.ts`: `POST /api/program` refuses a body
  declared larger than 1 MB with `413` before parsing it.
- `tests/postgres/profiles.test.ts`: an invitation creates no plan;
  `savePlanForProfile` saves one.
- `tests/backend/profile-scope.test.ts`: the new `POST` resolves the profile
  first.
- Queue plans: `tests/backend/queue-schedule.test.ts` (next-up rules, what a
  date resolves to, the week day shape), queue rules in
  `tests/backend/plan-validation.test.ts`, five queue scenarios in
  `tests/fixtures/custom-plan-scenarios.ts` (both databases), and
  `tests/postgres/queue-plan.test.ts` (Today's statement budget and no-write
  check, profile isolation, plan stored as a JSON object or string scalar).
  `tests/backend/plan-format-doc.test.ts` checks that both complete examples
  in PLAN-FORMAT.md are the test fixtures.
- Existing Block 1 tests run unchanged.

## Rollout

1. Merge and deploy. There is no schema migration.
2. Profiles that already have Block 1 see no change.
3. Save a plan for each new invitation with `pnpm profile:publish-plan`, or
   let the person save their own.

Rolling back after a custom plan has been saved is unsafe: the old code would
apply Block 1's swap and rotation rules to it. Queue plans also need no
migration. Rolling back after one has been saved would leave that profile
with only its fixed workouts: older code ignores `queue` when reading, and its
validator refuses a plan that has one.

## Open questions

- Time zone on the plan or the profile. The plan was the cheapest place, but
  a person who travels must save a new plan to change zone. A profile setting
  would need a migration and a second source of "today".
- No in-app editor. Saving a plan needs the MCP server (`save_plan`, see
  [MCP.md](MCP.md)), `curl` with a session cookie, or an operator.
- Some schedule labels are still keyed to Block 1 workout names.
  `anchoredReason` returns `daily` only for `flexibility` and `linked_check_in`
  only for `knee_checkin_from_tuesday`; the `fixed_event` role is given only
  to `boxing_class` and `handstand_session`. Every other fixed workout gets
  the role `date_bound` and the reason `fixed_event`. The labels are cosmetic,
  but should come from the plan.
- Other Block 1 wording and behaviour remain in the screens, and the
  validator is constrained to what they support rather than the screens being
  made data-driven: the flexibility timer always runs two rounds of exactly 8
  holds at 30 seconds (so a plan must list exactly 8), the intervals form says
  "1 minute fast at 7/10, then 2 minutes very easy", the check-in form asks
  for knee severity, and the Program page intro says weeks 1–2 collect load,
  reps, RIR and rest and that changes come from "your weekly Fitness project
  review". Each should come from the plan.
- `profile:publish-plan --block-1` saves Block 1 through the older
  `publishProductionProgram`, which does not release untouched future days
  (noted in [DEPLOYMENT.md](DEPLOYMENT.md)).
- The rotation-completion rows read by `week-block-state` (week schedule),
  `bulk-state` (Today, History, Review) and `getBlock` grow with the profile's
  whole history; the query count stays fixed, but row volume should be
  bounded before histories get long. A queue plan makes this grow faster:
  every completed queue workout is a row. Next-up only needs each queue key's
  latest completion before the date, so one row per key (plus any completions
  dated today or later) would do.
- Queue plans: a session not logged on its day cannot be added afterwards,
  because past dates cannot be edited and an untrained past day has no queue
  workout to start. A late-evening workout that runs past midnight is fine
  once started. Allowing a past-date "Add workout" would fix this, but changes
  the one-day edit's rules.
- Queue plans: a one-day edit made on a future date freezes that date's
  next-up workout as it was when the edit was made. If another workout is
  completed in between, that date still shows the frozen one.
- Queue plans: a one-day edit on a past date that was never trained (a
  workout changed or added, then not done) still shows that workout as not
  started in Review, as for any edited day.
