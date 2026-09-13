# Exercise guidance content review

**Status:** Implemented locally; Mihir approval required before program v4 is published to production
**Program artifact:** `block-1-2026-09-13-v4` / `2026-09-13.v4`

## Scope and exclusions

The v4 program contains up to three short, static action cues for selected
strength movements. The app does not generate, personalize, diagnose, or search
for guidance. Composite activities are intentionally omitted when their named
variations need different technique instructions.

The canonical copy lives in `src/data/exercise-guidance.ts`. Any later cue or
video change requires a new program version and content review.

## Video sources proposed for approval

Only direct HTTPS YouTube records are included. There are no search-result URLs,
embeds, thumbnails, autoplay parameters, or third-party scripts.

| Exercise | Video | Source |
| --- | --- | --- |
| Back squat | [How to Perform A Back Squat](https://www.youtube.com/watch?v=7v_V6xiA_AA) | Squat University |
| Bench press | [Bench Press for Maximum Muscle Growth \| Targeting The Muscle](https://www.youtube.com/watch?v=A0NBCkpYatQ) | Renaissance Periodization |
| Incline dumbbell press | [Incline Dumbbell Press BETTER \| Targeting The Muscle Series](https://www.youtube.com/watch?v=0f6-uCUKqgA) | Renaissance Periodization |

## Approval questions

1. Approve, revise, or reject the action cues in the canonical map.
2. Approve or reject each proposed video source independently.
3. Decide whether the omitted composite movements should remain without
   guidance or receive variation-specific exercise keys in a later version.

Program duration and summaries are unchanged. The open warm-up timer does not
imply a minimum duration, so no minutes were invented for Lower A or Lower B.
