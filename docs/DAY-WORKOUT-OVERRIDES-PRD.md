# Day workout overrides and current-set prefill — PRD

**Status:** Approved for implementation

**Requested:** 2026-10-16
**Product surface:** Today and active strength workout

## 1. Problem

Today is good at executing the program that was already scheduled, but it is not flexible at the level Mihir actually needs on a training day.

- If Today shows Lower A, there is no way to choose Upper A, Upper B, Lower B, a run, or another familiar workout for this date.
- If Today is a recovery day, there is no way to add a workout from the active program.
- `Adjust week` exchanges two untouched future bundles. It deliberately cannot change today, add a workout, or choose an arbitrary workout template.
- `Workout details` changes exercises inside a strength workout. It does not change the whole workout assigned to the date.

Set entry has a separate execution problem. The first set reasonably begins with evidence from the latest comparable workout, but later sets continue to prefer the same-numbered set from that old workout. Once a set has been completed today, the immediately preceding current-session set is the better operational default.

## 2. Outcomes

### Outcome A — choose a workout for one date

From Today, Mihir can:

1. Replace an untouched scheduled main workout with another workout from the active program.
2. Add an extra workout to today or a future date, including a recovery day.
3. Remove an untouched added workout.
4. Restore an untouched replacement to the originally scheduled workout.

Every change applies to one calendar date only. It does not modify the versioned program or rearrange another date.

### Outcome B — carry the current workout forward

For each exercise:

1. Set 1 starts from set 1 of the latest comparable exposure when available.
2. After today’s set N is completed, untouched set N+1 starts from today’s set N.
3. A recorded or manually edited set is never overwritten.

## 3. Product language

Use distinct language for distinct operations:

- `Adjust week` remains the two-date future bundle swap.
- `Change workout` replaces the selected date’s untouched scheduled main workout.
- `Add workout` adds an extra workout without removing scheduled work.
- `Restore planned workout` reverses an untouched replacement.
- `Remove added workout` removes an untouched addition.

Do not call the one-date action a “swap.”

## 4. Workout library

The picker is derived from the selected date’s stored/active versioned program. It is not inferred from History.

Include unique block templates whose kind is:

- `strength`
- `running`
- `skill`

Include concrete Lower A and Lower B variants. Exclude recovery, flexibility, check-ins, walks, and fixed classes. Warm-ups and exercise prescriptions travel inside their workout template.

Sort strength workouts first, then running, then skill, and alphabetically within each kind. Do not show a workout already active on that date.

This is a catalog of individual workouts, not day bundles. Choosing Upper A does not silently add Handstand or Flexibility.

## 5. Detailed behavior

### Scheduled training day

- An untouched main workout exposes a quiet `Change workout` action.
- Choosing another workout opens a review step: `Replace Lower A with Upper A for Thu, Oct 16?`
- Supporting copy: `This date only. Your program will not change.`
- After confirmation, Today shows Upper A in the original main position.
- The replacement inherits the original slot’s required/category semantics, so completing it satisfies that day’s planned main-work requirement.
- Today and History show `Planned Lower A · changed to Upper A for this date.`
- `Restore planned workout` is available until the replacement is started or receives evidence.

### Recovery day

- Recovery remains the planned main block.
- Today exposes `Add workout`.
- The selected workout appears as extra/optional work after the main block and does not increase required-work totals.
- Today and History show `Added for this date.`

### Extra workout on a training day

- `Add workout` is also available on a scheduled training day.
- The addition is optional, appears after required/later work, and does not satisfy or increase required completion.
- Duplicate active workout keys on one date are rejected.

### Locking and safety

A workout cannot be replaced, restored, or removed when any of the following is true:

- status is not `not_started`;
- a start or completion timestamp exists;
- a set or activity row exists, including incomplete evidence;
- a replacement, note, or frozen session prescription exists.

If the selected date is in the past, day editing is unavailable. Today and future program dates are eligible. The server revalidates eligibility at commit.

Once a workout starts, whole-workout identity is fixed. Exercise-level changes remain available through `Workout details` where currently supported.

An active one-date workout edit makes that date unavailable in `Adjust week`; the UI explains why. Restoring the planned workout or removing the final added workout clears the active day snapshot, after which the untouched date can be swapped again. This prevents two scheduling systems from silently disagreeing about the same date.

### Program and history provenance

- The published program remains immutable.
- A day change stores the source program id/version and frozen workout templates.
- A replacement preserves both original and effective workout identities.
- An addition is explicitly identified as added work.
- Later program publication cannot reinterpret a saved override or its history.
- Exports include the day prescription and change provenance.
- When all one-date changes are reversed before evidence exists, the active snapshot is cleared; there is no performed-work provenance to retain.

### Interaction concurrency

- Each day prescription has a nonnegative revision.
- The client submits the revision it displayed.
- A stale mutation returns `409 STALE_DAY` and does not partially write.
- The client reloads Today and asks Mihir to review the current state; it does not automatically retry the mutation.

## 6. Set-prefill policy

The exact precedence for an exercise set is:

1. Recorded set for this workout and position.
2. Manually touched draft for this workout and position.
3. Completed immediately previous set for the same exercise in this workout.
4. Same-numbered set from the latest comparable prior exposure.
5. Program baseline or plan reference.

Carrying from the previous current-session set copies:

- load mode;
- load value and unit, or named band;
- reps or left/right reps.

It clears observations that must be recorded again:

- RIR;
- notes and variation;
- duration/timed results;
- quality, contact height, and distance;
- set id, completion state, and rest data.

The rule never carries across exercise identities. If set 1 is corrected while set 2 is untouched, offer/apply the corrected carry without overwriting a touched or recorded set 2. Reloading during rest must reproduce the same next-set draft from persisted actuals.

## 7. User interface

Follow `DESIGN-SYSTEM-V2.md`.

- Put `Change workout` in the scheduled main block’s preview/actions, quieter than Start.
- Put one quiet `Add workout` action after the day rail. It must not compete with Quick start.
- Reuse the native modal pattern with a scrollable body and stable action region.
- Picker rows use rules, not cards. Show name, kind, duration, and summary.
- Review is explicit for replacement because required-work meaning changes.
- Addition can use one confirmation action after selection.
- All actions have 44px minimum targets, visible focus, complete accessible names, and usable 200% reflow.
- During a mutation, disable repeat submission and show `Saving…`.

Required copy:

| Context | Copy |
| --- | --- |
| Replacement entry | `Change workout` |
| Addition entry | `Add workout` |
| Picker support | `Choose from workouts in this program.` |
| One-date explanation | `This date only. Your program will not change.` |
| Replacement confirm | `Change workout` |
| Addition confirm | `Add workout` |
| Restore | `Restore planned workout` |
| Remove | `Remove added workout` |
| Stale response | `This day changed. Review it again before editing.` |
| Evidence lock | `This workout has started and can no longer be changed.` |

## 8. Non-goals

- Creating custom workout templates.
- Editing the published program.
- Copying workouts from arbitrary history.
- Moving or deleting recorded work.
- Automatically rescheduling the workout that was replaced.
- Cross-week or past-date editing.
- Drag-and-drop day building.
- Adding fixed classes, recovery, flexibility, checks, or walks from the picker.
- Coaching or recommending which workout Mihir should choose.
- Changing the visible previous-workout evidence grid; only preload precedence changes.

## 9. Acceptance criteria

1. On a recovery day, Mihir can add Upper A, start it, record it, and see `Added for this date` in History.
2. On an untouched Lower day, Mihir can change Lower to Upper B; required totals remain stable and History preserves both identities.
3. An untouched replacement can be restored and an untouched addition can be removed.
4. Started or evidenced workouts cannot be changed, restored, or removed through either UI or API.
5. A stale revision produces `409 STALE_DAY` without state or evidence loss.
6. Date-bound and fixed work remains unchanged.
7. Today reads remain read-only and within the existing PostgreSQL query budget.
8. SQLite and Postgres return equivalent projections and mutation behavior.
9. Set 1 uses prior-exposure set 1; after today’s set 1 is saved, untouched set 2 uses today’s set 1.
10. A touched/recorded set 2 beats carry-forward, and RIR/notes/timed observations are blank in a carried draft.
11. Refresh during rest reconstructs set 2 from the persisted current-session set 1.
12. Phone, desktop, keyboard, and 200% reflow keep Start/Continue and mutation controls reachable.
