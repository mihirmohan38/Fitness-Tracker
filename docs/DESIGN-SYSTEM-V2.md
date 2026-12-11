# Training Log — Design System v2

**Status:** Approved visual direction, ready for implementation  
**Reference states:** Today, Active Set, Rest  
**Purpose:** Make training execution feel calm, exact, and premium without ever obscuring the next action.

## 1. The governing idea

This is a **nocturnal training instrument**, not a fitness dashboard and not a luxury marketing site. Its premium character comes from restraint: a near-black field, fine structural rules, generous but purposeful space, one editorial serif voice, and highly legible controls.

When form and utility conflict, utility wins. A sweaty user must be able to identify the current action, change a value, and save a set immediately.

## 2. Visual foundations

### Color

Use monochrome for ordinary product state. Never rely on color alone.

| Token | Value | Use |
|---|---|---|
| `canvas` | `#0B0B0B` | Application background |
| `surface` | `#111111` | Raised surfaces only when needed |
| `ink` | `#F3F0E9` | Primary text and active rules |
| `ink-muted` | `#A6A4A0` | Supporting text and inactive navigation |
| `ink-faint` | `#5F5E5B` | Inactive dates, disabled content, quiet rules |
| `line` | `#4C4B48` | Standard dividers |
| `line-strong` | `#E9E5DC` | Active dividers and control outlines |
| `action-fill` | `#F3F0E9` | One primary action per working state |
| `action-ink` | `#0B0B0B` | Text on primary action |

Completion, warnings, and errors may introduce an accessible semantic accent only where state cannot be expressed with words and shape. The default visual language remains monochrome.

### Typography

| Role | Font direction | Use |
|---|---|---|
| Editorial | High-contrast serif (Canela/Noe Display equivalent) | Page title, exercise name, `Rest`, next-exercise name |
| UI | Precise neutral grotesk | Navigation, labels, buttons, block names, descriptions |
| Data | Tabular mono | Timers, load, reps, RIR, elapsed time |

- Serif is a hierarchy tool, not decoration. Never use it for labels, controls, dense data, or more than one focal element on a phone screen.
- Main working labels are at least 14px. Data entry values are 36–44px. The rest timer is 96–120px.
- Use tracked uppercase UI labels sparingly for compact metadata and actions. Normal sentence case is preferred for explanations.

### Layout and rhythm

- Base unit: 4px.
- Phone gutter: 24px, reduced to 16px only below 360px.
- Touch target: 48px minimum; 56–60px for steppers and primary actions during a workout.
- Rules do the grouping. Shadows, blur, gradients, and decorative containers do not.
- Content follows a consistent left edge. Numeric values align on their last digit.
- Border radius is normally `0`. Use a small 2px radius only if a platform control needs one for affordance; never use pills for primary app actions.

## 3. State hierarchy

Hierarchy is expressed in this order:

1. **Current action:** ivory filled action or bright rule.
2. **Current context:** bright type and strong divider.
3. **Supporting detail:** muted type.
4. **Future / inactive content:** faint type and quiet rules.

Do not create emphasis by making every element larger. Reduce competing content first.

## 4. Core components

### Week navigator

The week navigator is required on Today. It is an interaction, not decoration.

- One horizontal seven-day strip with back/next week controls.
- Each cell has abbreviated weekday, date, and a short focus label.
- The selected day is ivory with a thin underline and a small `Today` cue when appropriate.
- Other days are muted gray—not hidden—so the week stays scannable in monochrome.
- The selected state never uses a calendar-style box or filled chip.
- Every day and arrow is at least a 44px touch target and has a complete accessible name.

### Daily rail

The rail makes the day’s ordered work visible without turning blocks into generic cards.

- A single fine vertical line connects block markers.
- The current block marker is bright; future markers and line are muted; completed markers have a check plus a text status.
- Blocks are compact rows separated by rules, not padded rectangular cards.
- A row contains block name, factual description, duration/context, and, for the current block only, `Quick start`.

### Quick start

- Small outlined utility action on Today; it is intentionally quieter than the full-screen execution action.
- Copy: `Quick start →`, `Continue →`, or another direct verb.
- It must never occupy the full width or imply that the user is committing to the entire day.

### Active set instrument

- One exercise and one set are visible at a time.
- The exercise name is the screen’s only serif focal point.
- Prescription and source cue remain factual and close to the values.
- When exercise memory exists, a compact ruled evidence region directly below the prescription replaces the one-line source cue. It may show the prior workout's full set pattern and one factual record line; it is never a dashboard card or a prescription.
- Up to four prior sets may use a compact grid. Five or more sets and long named-band values use rows so the screen never scrolls horizontally.
- `Technique` and an optional external `Watch` link form one quiet, collapsed utility row. Cues expand inline and never introduce another filled action.
- Load, reps, and RIR use three identical stepped controls: decrement, large editable value, increment.
- `Complete set N` is the only filled primary action. It stays in a stable lower-screen location.

### Rest state

- The saved-set confirmation appears first, in plain words.
- The saved-set confirmation may include a quiet `Edit` action. Editing uses the same entry controls while the timestamp-based rest timer continues, then returns to Rest.
- `Rest.` is the sole serif heading; the countdown is the sole oversized element.
- `Pause` and `+30 sec` are equal secondary outlined controls.
- The next exercise and exact set are visible above one primary `Start next set` action.
- No automatic advance.

### Daily numbers

- On Today, one line directly beneath the required-progress statement, shown only when the person has a daily target or a recorded value for that date. It lists only the parts that have a value or a target, for example `Steps 7,200 / 10,000 · 1,850 / 2,200 kcal · Protein 110 / 150 g`.
- Muted, sentence-case text with tabular figures and a quiet bottom rule. No progress bars, percentages, color, icons or praise: the numbers are stated, not judged.
- The line is the entry point for hand-entered steps: it opens the standard dialog with one numeric field and one filled `Save` action.
- In the weekly Review, a compact ruled table titled `Daily numbers`: one row per day (steps, kcal, protein, carbs, fat), `—` for anything not recorded, and a final `Target` row. Shown only when the range has a target or a value. Never a chart.

### Navigation

- Four durable destinations: Today, History, Program, Review.
- Use compact text-first navigation on phone; selected destination has an underline, not a filled tile.
- Hide normal navigation during a focused workout, while retaining a clear back route.

### Workout details

- The progress segments remain passive; `Workout details` is the explicit entry point for exercise navigation and session-only changes.
- Each exercise row separates its primary navigation target from a trailing `More` action. Do not nest buttons or hide edit behavior in the progress bar.
- Add, change, edit, reorder, and skip controls are secondary actions inside the details sheet and never compete with the active set's primary action.

## 5. Screen contracts

### Today

Order: identity → date / week context → week navigator → `Today.` → required-progress statement → daily numbers line (when present) → daily rail → bottom navigation.

The page must answer “what do I do now?” before showing history, totals, achievements, or generic fitness content.

### Active workout

Order: back / workout context → exercise progress → current exercise and prescription → values → source cue → complete action.

No cards, expanded future exercises, charts, images, or motivational copy compete with the current set.

### Rest

Order: saved confirmation → rest heading → timer → rest controls → exact next action.

## 6. Interaction and accessibility

- Maintain WCAG AA contrast for all interactive text, controls, and selected states.
- State must be represented in words and not solely through tone or an icon.
- Respect reduced motion; interaction feedback is immediate and brief (80–160ms), with no page-load choreography.
- Use tabular figures for timers and all logged values so content does not shift.
- Preserve 44px+ targets even when the visual treatment is sparse.
- The system supports enlarged text by allowing descriptions and navigator labels to wrap rather than clip.

## 7. Explicit exclusions

No gradients, glass effects, neon, decorative photography in working states, gamified streaks, trophies, rounded dashboard cards, generic data widgets, or motivational slogans.

## 8. Approval reference

The approved visual anchor is the dark monochrome Today state with:

- italic/high-contrast serif `Today.` heading;
- compact seven-day navigator with underline-selected day and faded non-selected dates;
- descriptive, rule-separated training rail;
- compact outlined `Quick start` action;
- text-first underlined bottom navigation.

Active-set and rest mockups establish the execution patterns that this system must preserve.
