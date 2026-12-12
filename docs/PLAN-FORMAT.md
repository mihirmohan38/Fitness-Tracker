# Training plan format

Last updated: 2026-12-12 (plans without a start date, extras).

This is the reference for writing a training plan as JSON. It is enough to
write a valid plan from scratch without reading the code. Every rule marked
"enforced" below is checked by the validator in
`src/lib/server/plan-validation.ts`; a plan that breaks one is refused and
nothing is saved. Rules marked "advice" are not checked.

Design background: [PER-USER-PLANS-TDD.md](PER-USER-PLANS-TDD.md).

## The model

Each person (profile) has their own plans; one of them is **active** at a
time. A plan comes in one of two styles:

- A **weekly plan** is one weekly schedule that repeats every week: Push on
  Monday, Legs on Friday. This is the default.
- A **queue plan** lists workouts with no fixed day: Push, Pull, Legs, done
  one after another on whatever days the person trains. See
  [Queue plans](#queue-plans).

In both styles:

- The plan lists **workouts** per weekday (in a queue plan, only the ones
  fixed to a weekday). A workout is one thing a person
  starts and finishes, such as "Push" or "Mobility". In the JSON a workout is
  called a **block**: `schedule.monday` is an array of blocks. These docs say
  "workout" everywhere else.
- A workout contains **activities**: the exercises, runs, holds or check-ins
  done inside it, in order.
- A **program week** runs Sunday to Saturday. Week 1 starts on `startsOn`,
  which must be a Sunday. Week numbers count on from there.
- **`startsOn` is optional.** Leave it out and the plan starts on the day it
  is saved: the server sets `startsOn` to the Sunday that begins that week, in
  the plan's `timezone`, and stores it with the plan. Saved on Saturday
  2026-12-12, the plan gets `startsOn: "2026-12-06"`, so that Saturday is in
  week 1 and week 2 starts the next day. Give `startsOn` only when the plan
  must begin on a later week.
- A **key** is a short identifier such as `pull_heavy`. Workout keys and
  activity keys appear in record ids and URLs.
- **Today** is the current date in the plan's `timezone`.

The plan keeps running after `totalWeeks`; Today then shows
"Week N · Continuing program" until a new plan is saved.

## Queue plans

Use a queue plan when the person does not know which days they will train.
Instead of a weekly schedule, the plan lists its workouts in order under
`queue`, and each day they train they get the next one. They can still swap
it for another workout or add a second one on the day.

```text
"queue": [ <Push workout>, <Pull workout>, <Legs workout> ]
```

**Which workout a day shows.**

- **Next up** is the queue workout not done for the longest. Workouts never
  completed come first, in list order; otherwise the one whose most recent
  completion is oldest; a tie goes to the one earlier in the list. Doing
  Push, Pull, then choosing Push again makes Legs next.
- Only a workout marked complete counts as done. A skipped or partial one
  does not move the queue on, so it stays next.
- **Today** shows the next-up workout, worked out from completions on earlier
  dates.
- **After a queue workout is done, the day is done.** The day keeps that
  workout and no other queue workout appears on it. A second session is
  still possible: add a workout to the day by hand.
- **A day that already holds a queue workout keeps it**: started, completed,
  skipped, changed or added by hand. That is also how past days read back in
  History, Review and the export.
- **A past day with no queue workout stays empty.** Not training on a day is
  not a miss: nothing is recorded or shown as skipped, and Review counts
  nothing for it.
- A **future date** opened on Today previews the workout that would be next
  if nothing changes before then. The week strip shows future days as
  `Open` instead, and Review does not count a previewed workout.
- Completions are matched by workout key, including ones done under an
  earlier plan. Keep the keys when revising to continue where the person is.

**Choosing a different workout.** On a day the person can change the next-up
workout to any workout in the plan (Today, `Change workout`), add a second one
(`Add workout`), and restore the planned one. Once the chosen workout is
complete, next-up follows it like any other completion. The one-day edit's own
rules apply: only a `main` workout of kind `strength`, `running` or `skill`
can be changed, only those kinds can be chosen or added (plus any
[extra](#extras), which can only be added), and past dates
cannot be changed, so a session that was not logged on its day cannot be
added later.

**Fixed workouts.** `schedule` still works in a queue plan, for workouts tied
to a weekday such as a daily mobility routine or a Saturday class. A day shows
its queue workout first, then that weekday's fixed workouts. Fixed workouts
are planned work as in a weekly plan: a required one left undone on a past day
counts as not started in Review. Make a fixed workout `"required": false` if
it should not.

Enforced:

- `queue` lists 1–12 workouts, each with a different key. Each is a full
  workout definition, with the same fields and rules as any other workout.
- A queue plan has no `movement`, `rotations` or `pinnedVariants`: days are
  never swapped, and a queue already takes turns. Leave them out (an empty
  `{}` or `[]` is accepted).
- A workout key is either in the queue or in `schedule`, not both.

Weeks still run Sunday to Saturday from `startsOn` for week numbers and
Review. A queue plan usually leaves `startsOn` out: it starts on the day it is
saved, and earlier days of that week show nothing to make up. `totalWeeks`,
`calibrationWeeks` and `timezone` mean what they mean in a weekly plan.

### Complete example: queue plan

This queue plan passes the validator. It is the plan used by the tests
(`tests/fixtures/queue-plan.ts`). Push, Pull and Legs come up in turn on the
days the person trains; an optional Mobility routine is on every day.

```json
{
  "id": "ppl-queue-2026-12-13-v1",
  "name": "Push Pull Legs queue",
  "version": "v1",
  "startsOn": "2026-12-13",
  "totalWeeks": 8,
  "timezone": "Asia/Singapore",
  "queue": [
    {
      "key": "push",
      "name": "Push",
      "kind": "strength",
      "category": "main",
      "required": true,
      "estimatedMinutes": 45,
      "summary": "Push",
      "activities": [
          { "key": "bench_press", "name": "Bench press", "type": "exercise", "optional": false, "sets": { "min": 3, "max": 3 }, "reps": { "min": 5, "max": 8 }, "restSeconds": 120 },
          { "key": "overhead_press", "name": "Overhead press", "type": "exercise", "optional": false, "sets": { "min": 3, "max": 3 }, "reps": { "min": 5, "max": 8 }, "restSeconds": 120 }
      ]
    },
    {
      "key": "pull",
      "name": "Pull",
      "kind": "strength",
      "category": "main",
      "required": true,
      "estimatedMinutes": 45,
      "summary": "Pull",
      "activities": [
          { "key": "deadlift", "name": "Deadlift", "type": "exercise", "optional": false, "sets": { "min": 3, "max": 3 }, "reps": { "min": 5, "max": 8 }, "restSeconds": 120 },
          { "key": "barbell_row", "name": "Barbell row", "type": "exercise", "optional": false, "sets": { "min": 3, "max": 3 }, "reps": { "min": 5, "max": 8 }, "restSeconds": 120 }
      ]
    },
    {
      "key": "legs",
      "name": "Legs",
      "kind": "strength",
      "category": "main",
      "required": true,
      "estimatedMinutes": 45,
      "summary": "Legs",
      "activities": [
          { "key": "squat", "name": "Squat", "type": "exercise", "optional": false, "sets": { "min": 3, "max": 3 }, "reps": { "min": 5, "max": 8 }, "restSeconds": 120 }
      ]
    }
  ],
  "schedule": {
    "sunday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "monday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "tuesday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "wednesday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "thursday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "friday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }],
    "saturday": [{ "key": "mobility", "name": "Mobility", "kind": "recovery", "category": "later", "required": false, "estimatedMinutes": 10, "summary": "Easy mobility", "activities": [{ "key": "mobility_flow", "name": "Mobility flow", "type": "recovery", "optional": false, "durationSeconds": 600 }] }]
  }
}
```

## Extras

`extras` lists workouts the person does now and then, on days nobody can plan:
a tennis game, a Muay Thai class. An extra never appears on a day by itself.
On a day they do one, they choose it with `Add workout` on Today; it is added
beside the day's workouts as optional work and never counts as required.
Program lists extras under "Add when you want".

```text
"extras": [ <Sport workout> ]
```

- An extra can be any kind, including `class` and `recovery`: unlike planned
  workouts, every extra is offered by `Add workout`.
- An extra cannot take the place of a planned workout (`Change workout`)
  unless its kind is `strength`, `running` or `skill`.
- Completing an extra does not move a queue on, unless the extra has the key
  of a queue workout, which the validator refuses.
- Weekly and queue plans can both have extras.

Enforced:

- `extras` lists 1–12 workouts, each with a different key, with the same
  fields and rules as any other workout.
- An extra's key is not used in `schedule`, a rotation or `queue`: a workout
  is either planned or an extra.

## Saving a plan

A plan is saved for one profile and becomes that profile's active plan at
once. There is no plan editor in the app. Three ways to save one:

- **API.** `POST /api/program` with the plan JSON as the request body, as the
  signed-in person. The plan is saved for that person. The response has the
  same shape as `GET /api/program`. In local development there is no sign-in.
- **MCP.** The `save_plan` tool of the MCP server, from the person's own
  Claude or ChatGPT. It runs the same validation and saving as the API and
  reports problems as a tool error with the same `issues`. See
  [MCP.md](MCP.md).
- **Operator command.** From a terminal with `DIRECT_URL` set:

  ```bash
  pnpm profile:publish-plan person@example.com path/to/plan.json
  pnpm profile:publish-plan person@example.com --block-1   # built-in Block 1
  ```

  The profile must already exist (`pnpm profile:invite`). Problems are printed
  one per line.

A new profile has no plan. Until one is saved, data reads return
`404 NO_PROGRAM` and the app shows "No plan yet".

| Response | Meaning |
| --- | --- |
| `200` | Saved and active. Body: `{ program, lowerVariants, rotations }`. |
| `400 INVALID_PLAN` | The plan breaks a rule. `error.issues` lists every problem. |
| `400 INVALID_JSON` | The request body is not JSON. |
| `409 PLAN_CONFLICT` | A different plan is already saved under this `id`. |
| `413 PAYLOAD_TOO_LARGE` | The request declares a body over 1 MB; it is refused before it is read. |

## Top-level fields

Unknown fields are refused at every level of the plan except inside an
activity's `details`. The one exception is an activity's `baseline`, which is
accepted and ignored (see [Activity fields](#activity-fields)).

| Field | Type | Required | Default | Constraints (enforced) |
| --- | --- | --- | --- | --- |
| `id` | string | yes | | 1–80 characters: lowercase letters, digits, `.`, `-`, `_`; starts with a letter or digit. Names this exact plan within the profile; see [Revising a plan](#revising-a-plan). |
| `name` | string | yes | | 1–120 characters after trimming. Shown on Program and Review. |
| `version` | string | yes | | 1–60 characters after trimming. Shown on Program. |
| `startsOn` | string | no | The Sunday of the week the plan is saved in | A real `YYYY-MM-DD` date that is a Sunday. Leave it out to start the plan on the day it is saved. |
| `totalWeeks` | integer | yes | | 1–104. Used for "Week N of M". |
| `timezone` | string | no | `"America/Chicago"` | An IANA time zone name the server knows, up to 64 characters. |
| `calibrationWeeks` | integer[] | no | `[]` | Each 1–104 and not above `totalWeeks`; up to 104 entries. Those weeks are labelled "Calibration". |
| `schedule` | object | yes | | Keys are lowercase weekdays `sunday` … `saturday`; each value is an array of up to 12 workouts. Omitted days have no workouts. |
| `movement` | object | no | `{}` | Weekday → array of up to 12 workout keys. See [Movement](#movement-week-swaps). |
| `rotations` | array | no | `[]` | Up to 7 rotations. See [Rotations](#rotations). |
| `pinnedVariants` | object | no | `{}` | `YYYY-MM-DD` date → variant key. See [Pinned variants](#pinned-variants). |
| `queue` | array | no | | 1–12 workouts with no fixed weekday. Makes this a queue plan; see [Queue plans](#queue-plans). Cannot be combined with `movement`, `rotations` or `pinnedVariants`. |
| `extras` | array | no | | 1–12 workouts that are only ever added by hand. See [Extras](#extras). |

## Workout fields

A workout appears in `schedule.<weekday>`, as a rotation variant, in
`queue`, or in `extras`.

| Field | Type | Required | Constraints (enforced) |
| --- | --- | --- | --- |
| `key` | string | yes | 1–60 characters: lowercase letters, digits, `_`; starts with a letter. |
| `name` | string | yes | 1–120 characters after trimming. |
| `kind` | string | yes | One of the kinds below. |
| `category` | string | yes | `main`, `later` or `optional`. |
| `required` | boolean | yes | |
| `estimatedMinutes` | integer | yes | 0–600. |
| `summary` | string | yes | 1–300 characters after trimming. |
| `setupNotes` | string | no | Up to 1000 characters. |
| `activities` | array | yes | 1–40 activities with unique keys. |

Rules across the plan (enforced):

- A workout key may appear only once per weekday.
- A workout key used in more than one place (on several days, or in the
  schedule and in a rotation) must have exactly the same definition each time.
  A queue workout's key cannot be used in `schedule`.
  Missing defaults are filled in before the comparison, so an omitted
  `"optional": false` still matches.

| `kind` | What the app does with it |
| --- | --- |
| `strength` | Workout screen. During the workout the person can add exercises and change or skip one. |
| `running` | Workout screen. |
| `skill` | Workout screen. |
| `flexibility` | Opens the guided hold timer. Must follow the [flexibility rule](#flexibility-workouts). |
| `check_in` | Workout screen. |
| `recovery` | Workout screen. |
| `class` | Workout screen. |

Workouts of kind `strength`, `running` and `skill` are the ones offered when a
person adds or changes a workout for a single day. Only a `main` workout of
those kinds can be changed.

| `category` | Where Today shows it |
| --- | --- |
| `main` | The first open `main` workout is the day's next workout. |
| `later` | Under the later list. |
| `optional` | Under the optional list. |

`required: true` counts the workout in "N of M required blocks complete".
A workout with `estimatedMinutes: 0` shows "Recovery day" instead of a time.

## Activity fields

| Field | Type | Required | Default | Constraints (enforced) |
| --- | --- | --- | --- | --- |
| `key` | string | yes | | Same pattern as a workout key. Unique within its workout. |
| `name` | string | yes | | 1–120 characters after trimming. |
| `type` | string | yes | | One of the types below. |
| `optional` | boolean | no | `false` | An optional activity does not count towards finishing the workout. |
| `sets` | range | no | | Whole numbers 1–10. Required for `exercise`. |
| `reps` | range | no | | Whole numbers 1–100, plus optional `"perSide": true` (shown as "each side"). |
| `durationSeconds` | number or range | no | | A number above 0, or a range. |
| `rir` | range | no | | Reps in reserve, 0–10 (decimals allowed). |
| `restSeconds` | integer | no | | 0–900. |
| `loadReference` | object | no | | A starting load. Fields below. |
| `details` | object | no | | Free-form. Keys up to 60 characters; strings up to 2000 characters; arrays up to 64 items; numbers must be finite; nested at most 6 levels deep, counting `details` itself as level 1. `details.rounds`, if present, must be a whole number 1–30. |
| `guidance` | object | no | | Coaching cues and a video. Fields below. |
| `baseline` | any | no | | Accepted and ignored. Each exercise gets a fresh, empty baseline when the plan is saved. |

A **range** is `{ "min": n, "max": n }` with `min` not above `max`. Use the
same value twice for a fixed target: `{ "min": 3, "max": 3 }`. Ranges allow no
other fields. `durationSeconds` ranges take any numbers 0 or more; `sets`,
`reps` and `rir` ranges have the limits in the table, which are the limits the
workout screen accepts when a workout starts.

`loadReference` fields: `mode` (required; `bodyweight`, `added_weight`,
`external_weight`, `machine_assistance`, `named_band_assistance` or
`no_load`), `value` and `valueMax` (numbers, 0 or more), `unit` (`lb` or `kg`),
`label` (up to 120 characters; shown instead of the number when present).

`guidance` fields: `cues` (required; up to 3 strings of 1–200 characters) and
`video` (optional): `title` (1–200), `source` (1–100), `url` (an `https://`
YouTube link on `youtube.com`, `www.youtube.com`, `m.youtube.com` or
`youtu.be`, without a user name or password), `startSeconds` (integer,
0–86400).

| `type` | How it is recorded |
| --- | --- |
| `exercise` | Set by set: load, reps, RIR, rest. Needs `sets` (enforced). |
| `warmup` | An open timer the person stops. |
| `intervals` | A checklist of rounds; the count is `details.rounds` (1–30; 6 when absent). |
| `run` | Duration, effort 1–10, optional distance. |
| `sport` | Duration and effort. |
| `walk` | Duration and effort. |
| `skill` | Duration. |
| `class` | Duration. |
| `check_in` | A 0–10 severity and an optional note. |
| `recovery` | Marked done; no duration asked. |
| `flexibility` | Only inside a flexibility workout. |

Any activity that has `sets`, whatever its type, is recorded set by set.
The workout screen starts with `sets.min` set rows. When the plan is saved,
each exercise gets an empty `baseline` field. A `baseline` you send (for
example in a plan read from `GET /api/program`) is discarded and regenerated,
so a plan read from the app can be saved again under a new `id`.

Enforced as a final check: every workout, including each rotation variant and
each queue workout, is
started the way the workout screen starts it. A workout that would fail is
reported as `...: workout "<name>" cannot be started: <reason>`. The limits
above are meant to make this check unreachable; it is a backstop.

Advice:

- Use the same activity key for the same exercise in every workout. Previous
  performance and exercise history are matched by activity key.
- Put a `warmup` activity first if the workout has one. A warm-up cannot be
  moved or changed during a workout.
- Some on-screen wording still assumes Block 1: the `intervals` form says
  "1 minute fast at 7/10, then 2 minutes very easy", and the `check_in` form
  asks for knee severity.

### Flexibility workouts

Enforced: a workout with `"kind": "flexibility"` has exactly one activity, of
type `flexibility`, whose `details.holds` lists exactly 8 holds. Each hold is
`{ "key", "name", "side" }` with no other fields: `key` follows the key
pattern, `name` is 1–120 characters, and `side` is `"left"`, `"right"` or
`null` (shown after the name).

The timer always runs two rounds of the 8 holds (16 holds of 30 seconds, with
15 seconds between them). It does not read `rounds`, `holdSeconds` or
`transitionSeconds`, which is why the hold count is fixed.

```json
{
  "key": "flexibility",
  "name": "Flexibility",
  "kind": "flexibility",
  "category": "later",
  "required": true,
  "estimatedMinutes": 12,
  "summary": "Two rounds of eight holds",
  "activities": [
    {
      "key": "flexibility_routine",
      "name": "Flexibility routine",
      "type": "flexibility",
      "optional": false,
      "details": {
        "holds": [
          { "key": "pancake", "name": "Pancake stretch", "side": null },
          { "key": "pigeon_left", "name": "Pigeon stretch", "side": "left" },
          { "key": "pigeon_right", "name": "Pigeon stretch", "side": "right" },
          { "key": "wall_quad_left", "name": "Wall quad stretch", "side": "left" },
          { "key": "wall_quad_right", "name": "Wall quad stretch", "side": "right" },
          { "key": "chest", "name": "Chest stretch", "side": null },
          { "key": "lat", "name": "Lat stretch", "side": null },
          { "key": "wall_angel", "name": "Wall angel stretch", "side": null }
        ]
      }
    }
  ]
}
```

## Movement (week swaps)

A **week swap** exchanges the training of two days in the current program
week, for example when Monday is busy. `movement` says which days can be
swapped and which of their workouts move.

- A weekday with a non-empty list can be swapped. A weekday with no entry, or
  an empty list, cannot be swapped; the app shows it as fixed. A plan with no
  `movement` has no swappable days.
- The listed workouts move together to the other day. Workouts on that day
  that are not listed stay on their date.
- A swap needs both days to be after today and in the same program week. The
  workouts that would move must have nothing recorded, and neither day may
  have a one-day workout edit.

Enforced:

- Every listed key is scheduled on that weekday, or is a variant of that
  weekday's rotation.
- If a weekday has a rotation and a non-empty `movement` list, the list
  includes at least one of the rotation's variants. The whole rotation then
  moves; listing one variant is enough.
- A workout that moves on one weekday moves on every other swappable weekday
  it is scheduled on (or is a rotation variant of). Listing `push` in
  `movement.monday` while `push` is also scheduled on Friday, a swappable day,
  without being in `movement.friday` is refused: a swap could bring Monday's
  `push` to Friday, where the fixed one already is. List it on both days, or
  give the two workouts different keys. A fixed copy on a weekday with no
  `movement` entry is allowed, because nothing can be swapped onto that day.

## Rotations

A **rotation** is a set of workouts that take turns on one weekday, for
example three pull workouts on Wednesday. Each entry is
`{ "day": "<weekday>", "variants": [ <workout>, ... ] }`, where each variant is
a full workout definition.

Enforced:

- 2–8 variants, each with a different key.
- Every variant of a rotation has the same `kind`.
- At most one rotation per weekday.
- That weekday's `schedule` lists the first variant exactly once, and no other
  variant. The first variant stands in for the rotation there.
- A variant's key belongs to one rotation only, and cannot be scheduled on
  another weekday.

How it advances: on a given date the rotation is on variant number
*n mod (number of variants)*, where *n* is the number of that rotation's
workouts completed on earlier dates. Only a workout marked complete counts; a
missed, skipped, partial or replaced one does not advance it. A workout moved
by a week swap still counts. A recorded variant keeps its identity when the
day is read back.

## Pinned variants

`pinnedVariants` forces a rotation variant on one date:
`{ "2026-12-30": "pull_speed" }`.

Enforced: the date is a real date, not before `startsOn`, and the variant
belongs to the rotation of that date's weekday. A date after `totalWeeks` is
allowed, because the plan keeps running after its nominal end.

A pin does not change the counting. Completing the pinned workout advances
the rotation by one step, like any other completion.

## Time zone

`timezone` is an IANA name such as `"Europe/London"` or `"Asia/Singapore"`.
When it is absent the plan uses `America/Chicago`. It decides:

- which date Today, Program and Review open on;
- which days are in the past and can no longer be edited or swapped;
- which stored days follow a revised plan (see below).

## Size limit

A plan may be at most 200,000 bytes, measured as compact JSON (whitespace in
the file does not count), and nested at most 16 levels deep. There are also
per-field limits, listed in the tables above. `POST /api/program` refuses a
request that declares a body over 1 MB before reading it.

## Revising a plan

A saved plan never changes. To revise it, save the new version under a new
`id`, usually with a new `version` too.

- Saving a plan whose `id` is already saved with identical content does no
  harm: it just makes that plan active again.
- Saving different content under an existing `id` is refused with
  `409 PLAN_CONFLICT`.

When a plan is saved, each stored day is handled like this:

| Stored day | Plan it follows |
| --- | --- |
| On or after the cut-off, with nothing recorded | The new plan. |
| On or after the cut-off, with any recorded work | The plan it was stored under. |
| Before the cut-off | The plan it was stored under. |

The **cut-off** is the later of the new plan's `startsOn` and today. "Today"
is taken in whichever of the previously active plan's and the new plan's time
zones is further ahead, so a change of zone never releases a day that has
already begun somewhere.

"Recorded" means any of: a workout started, completed, skipped or replaced; a
logged set or activity; a note; an exercise change made during a workout; a
one-day workout edit. Dates with no stored day follow the active plan. Week
swaps made under the old plan do not carry over.

A day kept on the old plan can sit in the same week as days on the new plan.
It cannot be swapped, and an undo that would change it is refused; the week
shows it as "Follows a different plan".

Things to know when revising:

- Keep `startsOn` to keep the week numbers. Leaving it out starts week 1
  again in the week the revision is saved; in a weekly plan, earlier days of
  that week with no stored day then show the new plan's workouts as planned
  work. With a `startsOn` later than
  today, stored days before it keep the old plan, and a date before it with
  no stored day returns `404 BEFORE_PROGRAM_START`; the app shows "Plan not
  started" for it.
- Rotation position comes from completed workouts with the variant keys. Keep
  the keys to continue where the person is; new keys start at the first
  variant.
- The plan returned by `GET /api/program` can be edited and saved under a new
  `id`; its `baseline` fields are ignored. Block 1 is the exception: it is
  stored in an older form (with `lowerVariants` and no `movement`) that the
  validator refuses.

## Complete example: weekly plan

This plan passes the validator. It is the plan used by the tests
(`tests/fixtures/custom-plan.ts`), written out as JSON.

- Monday: Push, then Mobility. Wednesday: a three-way pull rotation.
  Friday: Legs. Saturday: Mobility. Sunday, Tuesday and Thursday are rest days.
- Monday, Wednesday and Friday can be swapped. When Monday is swapped, Push
  moves and Mobility stays on Monday. Saturday is fixed.
- Wednesday runs Pull (heavy), then Pull (volume), then Pull (speed), moving on
  after each completed one.

```json
{
  "id": "ppl-2026-12-13-v1",
  "name": "Push Pull Legs",
  "version": "v1",
  "startsOn": "2026-12-13",
  "totalWeeks": 8,
  "timezone": "Asia/Singapore",
  "schedule": {
    "monday": [
      {
        "key": "push",
        "name": "Push",
        "kind": "strength",
        "category": "main",
        "required": true,
        "estimatedMinutes": 45,
        "summary": "Push",
        "activities": [
          {
            "key": "bench_press",
            "name": "Bench press",
            "type": "exercise",
            "optional": false,
            "sets": { "min": 3, "max": 3 },
            "reps": { "min": 5, "max": 8 },
            "restSeconds": 120
          },
          {
            "key": "overhead_press",
            "name": "Overhead press",
            "type": "exercise",
            "optional": false,
            "sets": { "min": 3, "max": 3 },
            "reps": { "min": 5, "max": 8 },
            "restSeconds": 120
          }
        ]
      },
      {
        "key": "mobility",
        "name": "Mobility",
        "kind": "recovery",
        "category": "later",
        "required": true,
        "estimatedMinutes": 10,
        "summary": "Easy mobility",
        "activities": [
          {
            "key": "mobility_flow",
            "name": "Mobility flow",
            "type": "recovery",
            "optional": false,
            "durationSeconds": 600
          }
        ]
      }
    ],
    "wednesday": [
      {
        "key": "pull_heavy",
        "name": "Pull (heavy)",
        "kind": "strength",
        "category": "main",
        "required": true,
        "estimatedMinutes": 45,
        "summary": "Pull (heavy)",
        "activities": [
          {
            "key": "deadlift",
            "name": "Deadlift",
            "type": "exercise",
            "optional": false,
            "sets": { "min": 3, "max": 3 },
            "reps": { "min": 5, "max": 8 },
            "restSeconds": 120
          }
        ]
      }
    ],
    "friday": [
      {
        "key": "legs",
        "name": "Legs",
        "kind": "strength",
        "category": "main",
        "required": true,
        "estimatedMinutes": 45,
        "summary": "Legs",
        "activities": [
          {
            "key": "squat",
            "name": "Squat",
            "type": "exercise",
            "optional": false,
            "sets": { "min": 3, "max": 3 },
            "reps": { "min": 5, "max": 8 },
            "restSeconds": 120
          }
        ]
      }
    ],
    "saturday": [
      {
        "key": "mobility",
        "name": "Mobility",
        "kind": "recovery",
        "category": "later",
        "required": true,
        "estimatedMinutes": 10,
        "summary": "Easy mobility",
        "activities": [
          {
            "key": "mobility_flow",
            "name": "Mobility flow",
            "type": "recovery",
            "optional": false,
            "durationSeconds": 600
          }
        ]
      }
    ]
  },
  "movement": {
    "monday": ["push"],
    "wednesday": ["pull_heavy"],
    "friday": ["legs"]
  },
  "rotations": [
    {
      "day": "wednesday",
      "variants": [
        {
          "key": "pull_heavy",
          "name": "Pull (heavy)",
          "kind": "strength",
          "category": "main",
          "required": true,
          "estimatedMinutes": 45,
          "summary": "Pull (heavy)",
          "activities": [
            {
              "key": "deadlift",
              "name": "Deadlift",
              "type": "exercise",
              "optional": false,
              "sets": { "min": 3, "max": 3 },
              "reps": { "min": 5, "max": 8 },
              "restSeconds": 120
            }
          ]
        },
        {
          "key": "pull_volume",
          "name": "Pull (volume)",
          "kind": "strength",
          "category": "main",
          "required": true,
          "estimatedMinutes": 45,
          "summary": "Pull (volume)",
          "activities": [
            {
              "key": "barbell_row",
              "name": "Barbell row",
              "type": "exercise",
              "optional": false,
              "sets": { "min": 3, "max": 3 },
              "reps": { "min": 5, "max": 8 },
              "restSeconds": 120
            }
          ]
        },
        {
          "key": "pull_speed",
          "name": "Pull (speed)",
          "kind": "strength",
          "category": "main",
          "required": true,
          "estimatedMinutes": 45,
          "summary": "Pull (speed)",
          "activities": [
            {
              "key": "power_clean",
              "name": "Power clean",
              "type": "exercise",
              "optional": false,
              "sets": { "min": 3, "max": 3 },
              "reps": { "min": 5, "max": 8 },
              "restSeconds": 120
            }
          ]
        }
      ]
    }
  ]
}
```

## Validation errors

A refused plan returns every problem in `error.issues`; `error.message` repeats
the first three. Problems come in two passes:

1. **Shape.** Missing fields, wrong types, unknown fields, values out of range.
   Paths use array positions: `schedule.friday.0.key` is the first workout on
   Friday. At most 20 are listed.
2. **Rules.** Checked only once the shape is valid. Paths use keys:
   `schedule.friday.legs.squat` is the `squat` activity in workout `legs`.

So fixing every shape problem can reveal rule problems that were not listed
before.

| Message (example) | Meaning |
| --- | --- |
| `plan: Unrecognized key: "notes"` | A field the format does not have. Check spelling and level. |
| `schedule: Unrecognized key: "Monday"` | Weekday names are lowercase. |
| `schedule.friday.0.required: Invalid input: expected boolean, received undefined` | A required field is missing. |
| `schedule.friday.0.kind: Invalid option: expected one of ...` | A value outside the allowed list. |
| `schedule.friday.0.key: must be lowercase letters, digits or underscores, starting with a letter` | Bad workout or activity key. |
| `id: must be lowercase letters, digits, dots, dashes or underscores` | Bad plan id. |
| `startsOn: must be a YYYY-MM-DD date` | Not a real calendar date in that form. |
| `startsOn must be a Sunday; program weeks run Sunday to Saturday.` | Move `startsOn` to a Sunday. |
| `...sets: min must not exceed max` | A range is upside down. |
| `...activities.0.sets.max: Too big: expected number to be <=10.` | Sets are 1–10, reps 1–100, `rir` 0–10, `restSeconds` 0–900. |
| `...sets.min: Invalid input: expected int, received number.` | Sets and reps are whole numbers. |
| `...guidance.cues: Too big: expected array to have <=3 items.` | At most three cues, each up to 200 characters. |
| `...guidance.video.url: Video must use an HTTPS YouTube URL.` | Only YouTube links are shown. |
| `...details.rounds: must be a whole number from 1 to 30.` | Fix `details.rounds`. |
| `...details: nested more than 6 levels deep.` | Flatten `details`. |
| `The plan is nested too deeply (more than 16 levels).` | The plan's structure is far deeper than the format allows. |
| `...sets: Invalid input: expected object, received number` | Write `{ "min": 3, "max": 3 }`, not `3`. |
| `...activities: Too small: expected array to have >=1 items` | A workout needs at least one activity. |
| `schedule.friday.legs.squat: an exercise needs a sets range.` | Add `sets` to the exercise. |
| `schedule.friday.legs: activity keys must be unique within a workout.` | Two activities share a key. |
| `schedule.monday: a workout appears twice.` | The same workout key twice on one day. |
| `...: workout "mobility" is defined differently elsewhere in the plan.` | Make every copy of that workout identical. |
| `...: a flexibility workout needs exactly one flexibility activity whose details.holds lists exactly 8 holds, each { key, name, side } with side null, "left" or "right".` | See [Flexibility workouts](#flexibility-workouts). |
| `...: workout "Push" cannot be started: ...` | The workout screen would refuse this workout; fix the named workout. |
| `movement.friday: "push" is not scheduled on friday.` | A movement key that is not on that day. |
| `movement.wednesday: a rotation on a swappable day must move with it; add "pull_heavy".` | Add a rotation variant to that day's `movement`. |
| `movement.monday: "push" moves in a week swap on monday but is fixed on friday; ...` | List it in both days' `movement`, or use different keys. |
| `schedule.wednesday: list the rotation's first variant ("pull_heavy") exactly once, and no other variant.` | The day must list the first variant, once. |
| `schedule.friday: "pull_volume" belongs to the wednesday rotation and cannot also be scheduled on friday.` | Use a different key on the other day. |
| `rotations.wednesday: variants must have different keys.` | Two variants share a key. |
| `rotations: wednesday has more than one rotation.` | Merge them into one rotation. |
| `rotations: "pull_heavy" is a variant of more than one rotation; ...` | Give each rotation its own variant keys. |
| `rotations.wednesday: every variant must have the same kind.` | Make every variant the same `kind`. |
| `rotations.0.variants: Too small: expected array to have >=2 items` | A rotation needs at least two variants. |
| `pinnedVariants.2026-12-17: "pull_speed" is not a variant of a thursday rotation.` | The pin's date is on a weekday without that variant. |
| `pinnedVariants.2026-12-06: the date is before startsOn (2026-12-13).` | Pins must be on or after `startsOn`. |
| `timezone: "Singapore Time" is not a known time zone.` | Use an IANA name, such as `Asia/Singapore`. |
| `queue: Too small: expected array to have >=1 items` | A queue needs at least one workout; at most 12. |
| `queue: each workout must have a different key.` | Two queue workouts share a key. |
| `queue.legs.squat: an exercise needs a sets range.` | Queue workouts follow the same rules as any workout; paths use `queue.<workout key>`. |
| `schedule.monday: "pull" is in the queue and cannot also be fixed to monday; ...` | A workout is either in the queue or on a weekday. Use a different key for the fixed one. |
| `movement: a queue plan has no fixed training days to swap; remove movement.` | Queue plans have no week swaps. |
| `rotations: a queue plan cannot have rotations; list every workout that takes turns in queue instead.` | Move the variants into `queue`. |
| `pinnedVariants: a queue plan has no rotations to pin; remove pinnedVariants.` | Remove the pins. |
| `extras: each workout must have a different key.` | Two extras share a key. |
| `extras: "push" is already planned on a weekday, in a rotation or in the queue; ...` | A workout is either planned or an extra. Use a different key for the extra. |
| `calibrationWeeks: week 9 is beyond totalWeeks.` | Calibration weeks must be within the plan. |
| `The plan is too large (N bytes; the limit is 200000).` | Shorten the plan. |
