/**
 * Workout kinds that count as training: they can take the place of a planned
 * workout for one date. Classes, recovery and the like can only be added.
 */
export const TRAINING_WORKOUT_KINDS: ReadonlySet<string> = new Set(["strength", "running", "skill"]);

export function isTrainingWorkoutKind(kind: string): boolean {
  return TRAINING_WORKOUT_KINDS.has(kind);
}
