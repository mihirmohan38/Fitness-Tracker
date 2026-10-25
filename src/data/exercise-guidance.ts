import type { ExerciseGuidance } from "@/lib/contracts";

/**
 * Static, versioned technique content for unambiguous strength movements.
 *
 * Composite activity keys are deliberately omitted when their variations need
 * different setup or execution cues. Guidance is content, not live coaching:
 * changes to this map belong in a new program version and require review before
 * that version is published.
 */
export const exerciseGuidance: Readonly<Record<string, ExerciseGuidance>> = {
  pogos: {
    cues: [
      "Keep the knees softly bent.",
      "Bounce from the ankles.",
      "Land under the hips.",
    ],
  },
  box_jump: {
    cues: [
      "Jump with maximum intent from a stable start.",
      "Land quietly with the knees tracking over the feet.",
      "Stop the set when jump height or landing quality drops.",
    ],
  },
  hack_squat: {
    cues: [
      "Keep the pelvis and lower back supported by the pad.",
      "Descend only through a symptom-free range.",
      "Drive through the whole foot without bouncing at the bottom.",
    ],
  },
  supported_single_leg_rdl: {
    cues: [
      "Use one hand for support and keep the hips square.",
      "Reach the free leg back as the standing hip folds.",
      "Stop the range before the pelvis rotates or the back reacts.",
    ],
  },
  broad_jump: {
    cues: [
      "Swing the arms as the hips load.",
      "Drive forward through both feet.",
      "Land quietly and hold the finish.",
    ],
  },
  lateral_bound: {
    cues: [
      "Push sideways from the whole foot.",
      "Land on the opposite leg with the knee aligned over the foot.",
      "Hold the landing before the next rep.",
    ],
  },
  hanging_leg_raise: {
    cues: [
      "Begin from a still active hang.",
      "Curl the pelvis upward instead of only lifting the thighs.",
      "Lower without swinging.",
    ],
  },
  pistol_squat: {
    cues: [
      "Keep the working foot planted.",
      "Reach the free leg forward.",
      "Stand through the whole working foot.",
    ],
  },
  bulgarian_to_elevated_cossack: {
    cues: [
      "Complete the split squat before beginning the pivot.",
      "Turn the hips and feet together instead of twisting the lower back.",
      "Control the Cossack into the elevated working leg.",
    ],
  },
  long_lever_copenhagen: {
    cues: [
      "Support the top ankle and keep both knees extended.",
      "Keep the ribs, pelvis and legs in one straight line.",
      "Stop if the pelvis sags or the groin pinches.",
    ],
  },
  pallof_press: {
    cues: [
      "Stack the ribs over the pelvis before pressing.",
      "Press straight out without letting the torso rotate.",
      "Return under control while keeping the hips still.",
    ],
  },
  standing_calf_raise: {
    cues: [
      "Keep pressure through the base of the big toe.",
      "Rise as high as the ankle allows.",
      "Lower under control.",
    ],
  },
  suitcase_carry: {
    cues: [
      "Stand tall before walking.",
      "Keep the loaded hand beside the hip.",
      "Keep the shoulders level as you step.",
    ],
  },
  band_assisted_high_pull: {
    cues: [
      "Start each rep from a controlled hang.",
      "Pull the bar toward the lower chest.",
      "Keep the band path clear of the body.",
    ],
  },
  weighted_pull_up: {
    cues: [
      "Start each rep from a controlled hang.",
      "Drive the elbows down toward the sides.",
      "Keep the added load still beneath you.",
    ],
  },
  bench_press: {
    cues: [
      "Plant both feet before unracking.",
      "Touch the bar to the same lower-chest point.",
      "Keep the wrists stacked over the forearms.",
    ],
    video: {
      title: "Bench Press for Maximum Muscle Growth | Targeting The Muscle",
      source: "Renaissance Periodization",
      url: "https://www.youtube.com/watch?v=A0NBCkpYatQ",
    },
  },
  standing_overhead_press: {
    cues: [
      "Brace before the bar leaves the shoulders.",
      "Move the head back to clear the bar path.",
      "Finish with the bar stacked over mid-foot.",
    ],
  },
  incline_dumbbell_press: {
    cues: [
      "Plant both feet before the first rep.",
      "Lower the dumbbells beside the upper chest.",
      "Keep the wrists stacked over the forearms.",
    ],
    video: {
      title: "Incline Dumbbell Press BETTER | Targeting The Muscle Series",
      source: "Renaissance Periodization",
      url: "https://www.youtube.com/watch?v=0f6-uCUKqgA",
    },
  },
  lateral_raise: {
    cues: [
      "Start with the arms relaxed beside the body.",
      "Raise the elbows out to the sides.",
      "Lower under control.",
    ],
  },
  chest_fly: {
    cues: [
      "Set the shoulders against the bench or pad.",
      "Keep a soft bend in the elbows.",
      "Bring the upper arms together under control.",
    ],
  },
  triceps_extension: {
    cues: [
      "Set the upper arms before the first rep.",
      "Extend the elbows without swinging the torso.",
      "Return under control.",
    ],
  },
};

export function guidanceForExercise(key: string): ExerciseGuidance | undefined {
  return exerciseGuidance[key];
}
