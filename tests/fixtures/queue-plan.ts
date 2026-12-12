/**
 * A queue plan: Push, Pull and Legs with no fixed weekday, done in whatever
 * order "longest since done" gives, plus an optional Mobility fixed to every
 * day. docs/PLAN-FORMAT.md prints this plan as its queue example.
 */
const exercise = (key: string, name: string) => ({ key, name, type: "exercise", optional: false, sets: { min: 3, max: 3 }, reps: { min: 5, max: 8 }, restSeconds: 120 });
const strength = (key: string, name: string, exercises: Array<[string, string]>) => ({
  key, name, kind: "strength", category: "main", required: true, estimatedMinutes: 45, summary: name,
  activities: exercises.map(([exerciseKey, exerciseName]) => exercise(exerciseKey, exerciseName)),
});

const mobility = {
  key: "mobility", name: "Mobility", kind: "recovery", category: "later", required: false, estimatedMinutes: 10, summary: "Easy mobility",
  activities: [{ key: "mobility_flow", name: "Mobility flow", type: "recovery", optional: false, durationSeconds: 600 }],
};

/** Starts on Sunday 2026-12-13, in Singapore time, like the weekly fixture. */
export const queuePlanInput = {
  id: "ppl-queue-2026-12-13-v1",
  name: "Push Pull Legs queue",
  version: "v1",
  startsOn: "2026-12-13",
  totalWeeks: 8,
  timezone: "Asia/Singapore",
  queue: [
    strength("push", "Push", [["bench_press", "Bench press"], ["overhead_press", "Overhead press"]]),
    strength("pull", "Pull", [["deadlift", "Deadlift"], ["barbell_row", "Barbell row"]]),
    strength("legs", "Legs", [["squat", "Squat"]]),
  ],
  schedule: {
    sunday: [mobility],
    monday: [mobility],
    tuesday: [mobility],
    wednesday: [mobility],
    thursday: [mobility],
    friday: [mobility],
    saturday: [mobility],
  },
};

/** An extra: a workout with no day and no place in the queue, added by hand on days it happens. */
export const sportExtra = {
  key: "sport", name: "Sport", kind: "class", category: "optional", required: false, estimatedMinutes: 60, summary: "Tennis or Muay Thai, when you play",
  activities: [{ key: "sport_session", name: "Tennis or Muay Thai", type: "sport", optional: false }],
};
