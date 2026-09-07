# Design System — Training Log

**Status:** Superseded as visual guidance
**Source:** Product requirements in `docs/PRODUCT-DESIGN.md`

The approved visual system now lives in [`DESIGN-SYSTEM-V2.md`](docs/DESIGN-SYSTEM-V2.md). This document remains as historical product-context reference; its light palette and blue-first component styling are no longer the implementation target.

## Product context

- **What this is:** A single-user training execution and recording web app. It presents the approved daily plan and captures what actually happened.
- **Who it is for:** Mihir, primarily on an iPhone during training and secondarily on desktop during weekly review.
- **Category:** Personal fitness and workout logging.
- **Project type:** Mobile-first working application with a denser desktop review surface.
- **Memorable thing:** Open the app and immediately know what to do next.

## Aesthetic direction

- **Direction:** Focused athletic utility.
- **Decoration:** Minimal and intentional. Structure communicates state; decoration never competes with the next action.
- **Mood:** Calm, precise, and physically usable. It should feel closer to a well-designed training clipboard and interval timer than a motivational fitness brand.
- **Avoid:** neon bodybuilding imagery, gamified streak pressure, generic SaaS cards, gradient buttons, motivational slogans, and dense scientific dashboards on the Today screen.

## Distinctive device

A vertical progress rail connects the day’s training blocks. The current block is visually anchored to this rail, completed blocks close behind it, and later blocks remain quiet. This creates a visible route through the day without turning every activity into an identical card.

## Typography

- **Display and headings:** `Satoshi`, 600–700 weight. Compact, contemporary, and readable without feeling like corporate software.
- **Body and controls:** `Source Sans 3`, 400–600 weight. Clear at small mobile sizes and suitable for instructions.
- **Data and timers:** `IBM Plex Mono`, 500–600 weight, used only for tabular numbers, loads, reps, and countdowns.
- **Loading:** Self-hosted WOFF2 files in production. During the first local prototype, use local fallbacks if font files are not yet present.
- **Fallbacks:** `Avenir Next`, `Segoe UI`, sans-serif for headings/body; `SFMono-Regular`, `Menlo`, monospace for data.

### Type scale

| Token | Size | Line height | Use |
|---|---:|---:|---|
| `display` | 2rem / 32px | 1.1 | Today’s primary block or timer |
| `h1` | 1.625rem / 26px | 1.2 | Page title |
| `h2` | 1.25rem / 20px | 1.3 | Block and exercise title |
| `body-lg` | 1.0625rem / 17px | 1.5 | Important instruction |
| `body` | 1rem / 16px | 1.5 | Default copy and controls |
| `label` | 0.875rem / 14px | 1.4 | Field labels and metadata |
| `meta` | 0.75rem / 12px | 1.4 | Secondary timestamps only |

Main controls never use text below 14px.

## Color

### Approach

Restrained and semantic. Blue means available action, green means confirmed completion, amber means time currently running, and red is reserved for destructive actions or symptom warnings.

### Core palette

| Name | Hex | Use |
|---|---|---|
| `paper` | `#F6F8FB` | application background |
| `surface` | `#FFFFFF` | primary working surface |
| `ink` | `#142033` | primary text |
| `muted` | `#607086` | secondary text |
| `line` | `#DCE3EC` | structural dividers |
| `action` | `#1769E0` | primary actions and current state |
| `action-dark` | `#0E4EAD` | pressed and high-contrast action |
| `complete` | `#087F5B` | completed state |
| `timing` | `#B76500` | active timers and waiting state |
| `danger` | `#B42318` | destructive action and high symptom severity |
| `quiet` | `#EAF0F6` | secondary controls and inactive rail |

### Dark mode

Dark mode is deferred unless the first gym test shows a strong need. If added, surfaces should be redesigned rather than inverted, and semantic colors should be reduced in saturation while retaining contrast.

## Spacing

- **Base unit:** 4px.
- **Density:** Comfortable controls with compact supporting data.
- **Scale:** 2xs 2px, xs 4px, sm 8px, md 12px, lg 16px, xl 24px, 2xl 32px, 3xl 48px.
- **Mobile page gutter:** 16px.
- **Desktop page gutter:** 24–32px.
- **Primary touch target:** minimum 44px; preferred 48–52px during workouts.
- **Vertical rhythm:** 8px inside set rows, 16px between related activities, 24px between training blocks.

## Layout

- **Approach:** Grid-disciplined.
- **Mobile:** one primary column; no horizontal data tables during workouts.
- **Tablet:** one primary column with a contextual side panel where space allows.
- **Desktop Review:** two-column summary plus full-width comparison table.
- **Content width:** 680px for active work; up to 1180px for Weekly Review.
- **Alignment:** Left aligned. Timers and numeric values align on their last digit where practical.
- **Border radii:** 6px for inputs, 10px for grouped controls, 14px for the current primary surface, full radius only for compact status chips.
- **Borders:** Dividers carry more hierarchy than shadows. Shadows are reserved for the sticky rest-timer tray.

## Components

### Training block row

- Connected to the vertical daily progress rail.
- Uses state icon, name, concise prescription, time context, and one action.
- Current block receives the strongest surface treatment; completed and future blocks become progressively quieter.

### Set row

- Large numeric inputs for load, reps, and RIR.
- Completion control at the right edge within thumb reach.
- Prior values may be copied forward but remain editable.
- Completed rows collapse slightly while preserving their data.

### Rest timer tray

- Sticky to the bottom of the active workout.
- Amber timing state with large tabular numerals.
- `+30 sec`, `Stop`, and `Dismiss` remain visible.
- Never covers the current set inputs.

### Flexibility player

- Current movement name and side are the visual focus.
- Timer occupies the largest numeric treatment.
- Progress reads plainly, such as `5 of 16 holds`.
- Next hold is visible but quiet.

### Status language

Use: Scheduled, In progress, Partial, Complete, Skipped, Replaced.  
Avoid: Crushed it, Failed, Cheat day, Perfect week, Streak lost.

## Motion

- **Approach:** Minimal and functional.
- **Micro duration:** 80–120ms for press and completion feedback.
- **Short duration:** 160–220ms for expanding notes or collapsing a set.
- **Medium duration:** 250–320ms for changing exercises or routine holds.
- **Easing:** ease-out on entry, ease-in on exit, ease-in-out for position changes.
- **Reduced motion:** remove position animation; preserve immediate state feedback.
- No automatic page-load choreography.

## Iconography

- Simple outlined icons with consistent 1.75–2px strokes.
- Icons support text rather than replacing it for important states.
- Use familiar symbols for timer, completion, notes, history, and replacement.
- Do not use decorative muscle, flame, trophy, or lightning icons.

## Voice and copy

- Use direct labels: `Start Upper A`, `Complete set`, `Done warming up`, `Replace with sport`.
- State prescription factually: `3 sets · 4–6 reps · 1–2 RIR`.
- Surface uncertainty: `Starting reference: 140 lb`.
- Errors explain the action: `Set not saved. Your entry is still here. Retry.`
- Avoid motivational commentary and anthropomorphic coaching language.

## Safe choices

- Bottom navigation on mobile, because the four destinations are stable and frequent.
- Large touch targets and native numeric keyboards during workouts.
- Semantic completion and timer colors that match users’ learned expectations.
- Previous performance directly beside current prescription.

## Deliberate risks

### One connected daily rail instead of a dashboard grid

**Gain:** Today reads as an ordered training journey and makes the next action unmistakable.  
**Cost:** Less room for unrelated metrics and summary cards above the fold.

### Calm factual language instead of fitness motivation

**Gain:** The interface respects the user’s program and avoids guilt or hype.  
**Cost:** It may feel less playful than consumer fitness applications.

### Mixed typography for instructions and training data

**Gain:** Loads, reps, RIR, and timers scan quickly while longer instructions remain readable.  
**Cost:** Requires careful restraint so the data face does not make the product feel technical.

## Responsive rules

- The Today rail remains on every viewport.
- Set rows stack into labeled inputs below 390px rather than shrinking touch targets.
- Weekly comparison tables become grouped exercise sections on narrow screens.
- Sticky controls respect iPhone safe-area insets.
- Orientation changes do not reset timers or entered values.

## Accessibility

- WCAG AA contrast for text and functional states.
- Completion status is never color-only.
- Inputs retain visible labels.
- Focus rings use `action` with a 2px offset.
- Timer updates avoid excessive live-region announcements; announce completion once.
- Every icon-only control has an accessible name.

## Decisions log

| Date | Decision | Rationale |
|---|---|---|
| 2026-09-06 | Focused athletic utility | Supports quick physical use without fitness-brand noise |
| 2026-09-06 | Vertical Today progress rail | Makes the next prescribed action the memorable element |
| 2026-09-06 | Restrained semantic palette | Color communicates action, completion, timing, and risk |
| 2026-09-06 | Manual progression in v1 | The Fitness project remains responsible for training decisions |

## Approval questions

1. Does the calm, precise direction fit, or should the product feel more aggressive or energetic?
2. Is the vertical daily progress rail the right memorable device?
3. Should dark mode be included before the first real gym test?
4. Are the proposed typefaces acceptable, assuming they are self-hosted?
