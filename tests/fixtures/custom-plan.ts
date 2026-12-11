/** A plan that shares nothing with Block 1: different days, workouts, and a three-way rotation on Wednesday. */
const exercise = (key: string, name: string) => ({ key, name, type: "exercise", optional: false, sets: { min: 3, max: 3 }, reps: { min: 5, max: 8 }, restSeconds: 120 });
const strength = (key: string, name: string, exercises: Array<[string, string]>) => ({
  key, name, kind: "strength", category: "main", required: true, estimatedMinutes: 45, summary: name,
  activities: exercises.map(([exerciseKey, exerciseName]) => exercise(exerciseKey, exerciseName)),
});

const push = strength("push", "Push", [["bench_press", "Bench press"], ["overhead_press", "Overhead press"]]);
const pullHeavy = strength("pull_heavy", "Pull (heavy)", [["deadlift", "Deadlift"]]);
const pullVolume = strength("pull_volume", "Pull (volume)", [["barbell_row", "Barbell row"]]);
const pullSpeed = strength("pull_speed", "Pull (speed)", [["power_clean", "Power clean"]]);
const legs = strength("legs", "Legs", [["squat", "Squat"]]);
const mobility = {
  key: "mobility", name: "Mobility", kind: "recovery", category: "later", required: true, estimatedMinutes: 10, summary: "Easy mobility",
  activities: [{ key: "mobility_flow", name: "Mobility flow", type: "recovery", optional: false, durationSeconds: 600 }],
};

/** Starts on Sunday 2026-12-13. Mon/Wed/Fri can be swapped; Saturday mobility cannot. */
export const customPlanInput = {
  id: "ppl-2026-12-13-v1",
  name: "Push Pull Legs",
  version: "v1",
  startsOn: "2026-12-13",
  totalWeeks: 8,
  timezone: "Asia/Singapore",
  schedule: {
    monday: [push, mobility],
    wednesday: [pullHeavy],
    friday: [legs],
    saturday: [mobility],
  },
  movement: { monday: ["push"], wednesday: ["pull_heavy"], friday: ["legs"] },
  rotations: [{ day: "wednesday", variants: [pullHeavy, pullVolume, pullSpeed] }],
};

export const CUSTOM_WEEK = { sunday: "2026-12-13", monday: "2026-12-14", tuesday: "2026-12-15", wednesday: "2026-12-16", friday: "2026-12-18", saturday: "2026-12-19", nextWednesday: "2026-12-23", thirdWednesday: "2026-12-30", fourthWednesday: "2027-01-06" };
