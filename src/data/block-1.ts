import type { BlockCategory, JsonValue, PrescriptionActivity } from "@/lib/contracts";
import { evidenceBaselines, noBaseline } from "./baselines";
import { guidanceForExercise } from "./exercise-guidance";

export interface PlanBlock {
  key: string;
  name: string;
  kind: string;
  category: BlockCategory;
  required: boolean;
  estimatedMinutes: number;
  summary: string;
  setupNotes?: string;
  activities: PrescriptionActivity[];
}

export interface BlockOnePlan {
  id: string;
  name: string;
  version: string;
  startsOn: string;
  totalWeeks: number;
  timezone: string;
  calibrationWeeks: number[];
  schedule: Record<string, PlanBlock[]>;
  /**
   * Legacy Block 1 fields. Plans published before per-user plans describe their
   * one rotation (Sunday alternates Lower A / Lower B) with these, and rely on
   * `blockOneMovementPolicy` for which workouts move in a week swap.
   */
  lowerAlternation?: { first: string; nextAfterCompletedSession: string[] };
  pinnedLowerVariants?: Record<string, string>;
  lowerVariants?: PlanBlock[];
  /**
   * Per weekday (lowercase), the keys of the workouts that move together when
   * that day is swapped with another. A weekday with no entry cannot be swapped.
   */
  movement?: Record<string, string[]>;
  /**
   * Workouts that take turns on a weekday. Each completed workout from a
   * rotation advances it to the next variant. The weekday's `schedule` lists
   * the first variant as the placeholder.
   */
  rotations?: PlanRotationDefinition[];
  /** Forces a rotation's variant on a specific date (YYYY-MM-DD -> workout key). */
  pinnedVariants?: Record<string, string>;
  /**
   * A queue plan's workouts, in order, with no fixed weekday. A date shows the
   * one not done for longest (see `nextQueueWorkout`). Absent on a weekly plan.
   */
  queue?: PlanBlock[];
  /**
   * Workouts with no weekday and no place in the queue. They never appear on
   * their own; the person adds one to a date with Add workout. Absent when the
   * plan has none.
   */
  extras?: PlanBlock[];
}

export interface PlanRotationDefinition {
  /** Lowercase weekday name. */
  day: string;
  variants: PlanBlock[];
}

export const blockOneMovementPolicy = {
  sunday: ["lower_a", "lower_b"],
  monday: ["upper_a", "handstand_five"],
  wednesday: ["recovery", "walk"],
  thursday: ["upper_b", "handstand_five"],
  friday: ["easy_run", "optional_muscle_up", "optional_handstand"],
} as const;

export type MovableDayName = keyof typeof blockOneMovementPolicy;

const exercise = (
  key: string,
  name: string,
  sets: number | [number, number],
  reps?: number | [number, number],
  details: Record<string, JsonValue> = {},
): PrescriptionActivity => ({
  key,
  name,
  type: "exercise",
  optional: false,
  sets: { min: typeof sets === "number" ? sets : sets[0], max: typeof sets === "number" ? sets : sets[1] },
  ...(reps === undefined
    ? {}
    : { reps: { min: typeof reps === "number" ? reps : reps[0], max: typeof reps === "number" ? reps : reps[1], ...(details.perSide ? { perSide: true } : {}) } }),
  details,
  baseline: noBaseline(),
  ...(guidanceForExercise(key) ? { guidance: guidanceForExercise(key) } : {}),
});

export const genericWarmupActivity: PrescriptionActivity = {
  key: "warmup",
  name: "Generic warm-up",
  type: "warmup",
  optional: false,
  details: { openTimer: true },
};

export const flexibilityHolds = [
  { key: "pancake", name: "Pancake stretch", side: null },
  { key: "pigeon_left", name: "Pigeon stretch", side: "left" },
  { key: "pigeon_right", name: "Pigeon stretch", side: "right" },
  { key: "wall_quad_left", name: "Wall quad stretch", side: "left" },
  { key: "wall_quad_right", name: "Wall quad stretch", side: "right" },
  { key: "chest", name: "Chest stretch", side: null },
  { key: "lat", name: "Lat stretch", side: null },
  { key: "wall_angel", name: "Wall angel stretch", side: null },
] as const;

const flexibilityBlock: PlanBlock = {
  key: "flexibility",
  name: "Flexibility",
  kind: "flexibility",
  category: "later",
  required: true,
  estimatedMinutes: 12,
  summary: "Two rounds · 8 holds · 30 seconds each",
  activities: [{
    key: "flexibility_routine",
    name: "Flexibility routine",
    type: "flexibility",
    optional: false,
    durationSeconds: 705,
    details: {
      rounds: 2,
      holdSeconds: 30,
      transitionSeconds: 15,
      autoStartNext: true,
      holds: flexibilityHolds.map((hold) => ({ ...hold })),
      totalHolds: 16,
    },
  }],
};

const handstandFive: PlanBlock = {
  key: "handstand_five",
  name: "Handstand",
  kind: "skill",
  category: "later",
  required: true,
  estimatedMinutes: 5,
  summary: "About 5 minutes",
  activities: [{ key: "handstand", name: "Handstand", type: "skill", optional: false, durationSeconds: 300, details: { bestControlledHoldOptional: true } }],
};

export const lowerABlock: PlanBlock = {
  key: "lower_a",
  name: "Lower A",
  kind: "strength",
  category: "main",
  required: true,
  estimatedMinutes: 80,
  summary: "Box jumps, hack squats, pistols, unilateral hinges and trunk strength",
  activities: [
    genericWarmupActivity,
    { ...exercise("pogos", "Pogos", 3), durationSeconds: { min: 10, max: 15 } },
    { ...exercise("box_jump", "Box jump", 4, 3), restSeconds: 90, details: { qualityOptional: true, stopOnHeightOrLandingDrop: true } },
    { ...exercise("hack_squat", "Hack squat", 4, [6, 10]), rir: { min: 2, max: 2 }, restSeconds: 180, details: { symptomFreeRangeRequired: true, backSupported: true } },
    { ...exercise("pistol_squat", "Pistol squat", 3, [3, 6], { perSide: true, qualitySets: true }), loadReference: { mode: "bodyweight", label: "Bodyweight" }, restSeconds: 120 },
    { ...exercise("supported_single_leg_rdl", "Supported single-leg RDL", 3, [6, 8], { perSide: true }), rir: { min: 2, max: 2 }, restSeconds: 120, details: { perSide: true, handSupportRequired: true, symptomFreeRangeRequired: true } },
    { ...exercise("seated_leg_curl", "Seated leg curl", 2, [8, 12]), restSeconds: 90 },
    { ...exercise("seated_calf_raise", "Seated calf raise", 2, [10, 15]), restSeconds: 90 },
    { ...exercise("long_lever_copenhagen", "Long-lever Copenhagen plank", 2, undefined, { perSide: true }), loadReference: { mode: "bodyweight", label: "Bodyweight" }, durationSeconds: { min: 10, max: 20 }, restSeconds: 60 },
  ],
};

export const lowerBBlock: PlanBlock = {
  key: "lower_b",
  name: "Lower B",
  kind: "strength",
  category: "main",
  required: true,
  estimatedMinutes: 85,
  summary: "Jumps, lateral bounds, hack squats, a rotational split-squat flow and trunk strength",
  activities: [
    genericWarmupActivity,
    { ...exercise("broad_jump", "Broad jump", 4, [2, 3]), details: { distanceOptional: true, cleanLandingPriority: true } },
    exercise("lateral_bound", "Lateral bound", 3, 3, { perSide: true }),
    { ...exercise("hanging_leg_raise", "Hanging leg raise", 3, [6, 10]), loadReference: { mode: "bodyweight", label: "Bodyweight" }, restSeconds: 90 },
    { ...exercise("hack_squat", "Hack squat", 3, [8, 10]), rir: { min: 2, max: 2 }, restSeconds: 180, details: { symptomFreeRangeRequired: true, backSupported: true } },
    { ...exercise("bulgarian_to_elevated_cossack", "Bulgarian split squat to elevated Cossack squat", 2, 4, { perSide: true, qualitySets: true }), loadReference: { mode: "bodyweight", label: "Bodyweight" }, restSeconds: 120, details: { perSide: true, flowDefinition: "One Bulgarian split squat, controlled whole-body pivot, then one elevated Cossack squat into the bench leg.", initialLoad: "bodyweight", progression: "Add a 5–10 lb plate only after a symptom-free session and next morning.", lumbarTwistProhibited: true } },
    { ...exercise("supported_single_leg_rdl", "Supported single-leg RDL", 3, [6, 8], { perSide: true }), rir: { min: 2, max: 2 }, restSeconds: 120, details: { perSide: true, handSupportRequired: true, symptomFreeRangeRequired: true } },
    { ...exercise("standing_calf_raise", "Standing calf raise", 2, [10, 15]), restSeconds: 60 },
    { ...exercise("long_lever_copenhagen", "Long-lever Copenhagen plank", 2, undefined, { perSide: true }), loadReference: { mode: "bodyweight", label: "Bodyweight" }, durationSeconds: { min: 10, max: 20 }, restSeconds: 60 },
    { ...exercise("suitcase_carry", "Suitcase carry", 2, undefined, { perSide: true }), durationSeconds: 30, restSeconds: 60, details: { perSide: true } },
  ],
};

const upperA: PlanBlock = {
  key: "upper_a",
  name: "Upper A",
  kind: "strength",
  category: "main",
  required: true,
  estimatedMinutes: 60,
  summary: "High pulls, weighted pull-ups, bench, rows and presses",
  activities: [
    genericWarmupActivity,
    { ...exercise("band_assisted_high_pull", "Band-assisted high pull", 3, [2, 3]), loadReference: { mode: "named_band_assistance", label: "thick band" }, baseline: evidenceBaselines.band_assisted_high_pull, details: { contactHeightRequired: true, explosive: true } },
    { ...exercise("weighted_pull_up", "Weighted pull-up", 3, [3, 5]), rir: { min: 1, max: 2 }, loadReference: { mode: "added_weight", value: 15, valueMax: 20, unit: "lb" }, baseline: evidenceBaselines.weighted_pull_up },
    { ...exercise("bench_press", "Bench press", 3, [4, 6]), rir: { min: 1, max: 2 }, loadReference: { mode: "external_weight", value: 140, unit: "lb" }, baseline: evidenceBaselines.bench_press },
    exercise("chest_supported_or_cable_row", "Chest-supported row or cable row", 3, [6, 10], { variationRequired: true }),
    exercise("standing_overhead_press", "Standing overhead press", 3, [5, 8]),
    exercise("ring_support_or_dip", "Ring support or ring dip", 2, undefined, { variationRequired: true, qualitySets: true }),
    exercise("accessory_slot", "Curls or rear delts — choose one", 2, [8, 15], { variationRequired: true, allowedVariations: ["curls", "rear delts"] }),
  ],
};

const upperB: PlanBlock = {
  key: "upper_b",
  name: "Upper B",
  kind: "strength",
  category: "main",
  required: true,
  estimatedMinutes: 60,
  summary: "Muscle-up drill, incline press, chin-ups, rows and accessories",
  activities: [
    genericWarmupActivity,
    exercise("banded_muscle_up_or_transition", "Banded full muscle-up or transition drill", 3, [2, 4], { variationRequired: true, bandLabelSupported: true, qualityOptional: true }),
    exercise("incline_dumbbell_press", "Incline dumbbell press", 3, [6, 10]),
    exercise("chin_up_or_pull_up", "Chin-up or bodyweight pull-up", 3, [5, 8], { variationRequired: true }),
    exercise("ring_or_cable_row", "Ring row or cable row", 3, [8, 12], { variationRequired: true }),
    exercise("lateral_raise", "Lateral raise", [2, 3], [10, 15]),
    exercise("chest_fly", "Chest fly", 2, [8, 15]),
    exercise("triceps_extension", "Triceps extension", 2, [8, 12]),
    exercise("biceps_or_hammer_curl", "Biceps or hammer curl", 2, [8, 12], { variationRequired: true }),
  ],
};

const intervals: PlanBlock = {
  key: "speed_intervals",
  name: "Speed intervals",
  kind: "running",
  category: "main",
  required: true,
  estimatedMinutes: 28,
  summary: "5–10 minute warm-up · 6 × 1 minute fast / 2 minutes easy",
  activities: [
    { key: "running_warmup", name: "Easy running warm-up", type: "warmup", optional: false, durationSeconds: { min: 300, max: 600 } },
    { key: "intervals", name: "Six speed rounds", type: "intervals", optional: false, durationSeconds: 1080, details: { rounds: 6, fastSeconds: 60, recoverySeconds: 120, fastEffort: 7, recovery: "very easy jog or walk" } },
  ],
};

const muscleUpMicrodose: PlanBlock = {
  key: "muscle_up_microdose",
  name: "Muscle-up microdose",
  kind: "skill",
  category: "later",
  required: true,
  estimatedMinutes: 8,
  summary: "2–3 × 2 assisted high pulls · all explosive",
  activities: [{ ...exercise("assisted_high_pull", "Assisted high pull", [2, 3], 2), type: "skill", details: { explosive: true, bandLabelSupported: true, contactHeightOptional: true } }],
};

const kneeCheckins: PlanBlock = {
  key: "knee_checkins",
  name: "Knee check-ins",
  kind: "check_in",
  category: "later",
  required: true,
  estimatedMinutes: 1,
  summary: "During · evening",
  activities: ["during", "evening"].map((timing) => ({ key: `knee_${timing}`, name: `Knee · ${timing}`, type: "check_in" as const, optional: false, details: { timing, severityScale: [0, 10], noteOptional: true } })),
};

const nextMorningKneeCheckin: PlanBlock = {
  key: "knee_checkin_from_tuesday",
  name: "Knee check-in from Tuesday speed",
  kind: "check_in",
  category: "later",
  required: true,
  estimatedMinutes: 1,
  summary: "Next-morning knee observation from Tuesday speed",
  activities: [{
    key: "knee_next_morning",
    name: "Knee · next morning",
    type: "check_in",
    optional: false,
    details: { timing: "next_morning", source: "Tuesday speed intervals", severityScale: [0, 10], noteOptional: true },
  }],
};

const recovery: PlanBlock = {
  key: "recovery",
  name: "Recovery",
  kind: "recovery",
  category: "main",
  required: true,
  estimatedMinutes: 0,
  summary: "Rest from programmed training",
  activities: [{ key: "rest", name: "Rest from programmed training", type: "recovery", optional: false }],
};

const walk: PlanBlock = {
  key: "walk",
  name: "Walk",
  kind: "recovery",
  category: "optional",
  required: false,
  estimatedMinutes: 30,
  summary: "Optional walk",
  activities: [{ key: "walk", name: "Walk", type: "walk", optional: true }],
};

const fridayRun: PlanBlock = {
  key: "easy_run",
  name: "Easy run",
  kind: "running",
  category: "main",
  required: true,
  estimatedMinutes: 40,
  summary: "35–45 minutes conversational · or 60–90 minute sport replacement",
  setupNotes: "Replace with a meaningful padel or tennis session when appropriate.",
  activities: [{ key: "easy_run", name: "Conversational run", type: "run", optional: false, durationSeconds: { min: 2100, max: 2700 }, details: { effortScale: [1, 10], distanceOptional: true, replacement: { types: ["padel", "tennis"], durationSeconds: { min: 3600, max: 5400 } } } }],
};

const optionalFridayMuscleUp: PlanBlock = {
  ...muscleUpMicrodose,
  key: "optional_muscle_up",
  category: "optional",
  required: false,
  summary: "2 × 2–3 if elbows and shoulders feel fresh",
  activities: [{ ...exercise("assisted_high_pull", "Assisted high pull", 2, [2, 3]), type: "skill", optional: true, details: { condition: "elbows and shoulders feel fresh", bandLabelSupported: true } }],
};

const optionalFridayHandstand: PlanBlock = { ...handstandFive, key: "optional_handstand", category: "optional", required: false, activities: handstandFive.activities.map((a) => ({ ...a, optional: true })) };

const boxing: PlanBlock = {
  key: "boxing_class",
  name: "Boxing class",
  kind: "class",
  category: "main",
  required: true,
  estimatedMinutes: 60,
  summary: "Boxing class",
  activities: [{ key: "boxing", name: "Boxing class", type: "class", optional: false }],
};

const handstandClass: PlanBlock = {
  key: "handstand_session",
  name: "Handstand session",
  kind: "class",
  category: "later",
  required: true,
  estimatedMinutes: 120,
  summary: "Two-hour handstand session",
  activities: [{ key: "handstand_session", name: "Handstand session", type: "class", optional: false, durationSeconds: 7200 }],
};

export const blockOnePlan: BlockOnePlan = {
  id: "block-1-2026-10-25-v7",
  name: "Block 1",
  version: "2026-10-25.v7",
  startsOn: "2026-09-06",
  totalWeeks: 12,
  timezone: "America/Chicago",
  calibrationWeeks: [1, 2],
  lowerAlternation: { first: "lower_a", nextAfterCompletedSession: ["lower_b", "lower_a"] },
  pinnedLowerVariants: { "2026-10-25": "lower_b" },
  lowerVariants: [lowerABlock, lowerBBlock],
  schedule: {
    monday: [upperA, handstandFive, flexibilityBlock],
    tuesday: [intervals, muscleUpMicrodose, handstandFive, kneeCheckins, flexibilityBlock],
    wednesday: [recovery, nextMorningKneeCheckin, walk, flexibilityBlock],
    thursday: [upperB, handstandFive, flexibilityBlock],
    friday: [fridayRun, optionalFridayMuscleUp, optionalFridayHandstand, flexibilityBlock],
    saturday: [boxing, handstandClass, flexibilityBlock],
    sunday: [lowerABlock, flexibilityBlock],
  },
};

export function planForDay(dayName: string, lowerKey: "lower_a" | "lower_b" = "lower_a"): PlanBlock[] {
  const blocks = blockOnePlan.schedule[dayName.toLowerCase()] ?? [];
  if (dayName.toLowerCase() !== "sunday" || lowerKey === "lower_a") return blocks;
  return blocks.map((block) => (block.key === "lower_a" ? lowerBBlock : block));
}
