import type { ExerciseBaseline } from "@/lib/contracts";

const emptySuggested: ExerciseBaseline["suggested"] = {
  loadMode: null,
  loadValue: null,
  loadUnit: null,
  bandLabel: null,
  reps: null,
  leftReps: null,
  rightReps: null,
  rir: null,
};

export function noBaseline(): ExerciseBaseline {
  return {
    status: "missing",
    basis: "none",
    label: "No baseline yet",
    suggested: { ...emptySuggested },
    observed: null,
    provenance: null,
  };
}

export const evidenceBaselines = {
  back_squat: {
    status: "available",
    basis: "plan_reference",
    label: "Suggested start: 135 lb",
    suggested: { ...emptySuggested, loadMode: "external_weight", loadValue: 135, loadUnit: "lb" },
    observed: null,
    provenance: {
      sourcePath: "docs/PROGRAM-BLOCK-1.md",
      sourceLine: 27,
      sourceDate: null,
      sourceSetId: null,
      evidenceKind: "calibration_reference",
      confidence: "high",
    },
  },
  band_assisted_high_pull: {
    status: "available",
    basis: "plan_reference",
    label: "Suggested assistance: thick band",
    suggested: { ...emptySuggested, loadMode: "named_band_assistance", bandLabel: "thick band" },
    observed: null,
    provenance: {
      sourcePath: "docs/PROGRAM-BLOCK-1.md",
      sourceLine: 47,
      sourceDate: null,
      sourceSetId: null,
      evidenceKind: "prescribed_assistance",
      confidence: "high",
    },
  },
  weighted_pull_up: {
    status: "available",
    basis: "plan_reference",
    label: "Suggested range: +15–20 lb",
    suggested: {
      ...emptySuggested,
      loadMode: "added_weight",
      loadValueRange: { min: 15, max: 20 },
      loadUnit: "lb",
    },
    observed: null,
    provenance: {
      sourcePath: "docs/PROGRAM-BLOCK-1.md",
      sourceLine: 48,
      sourceDate: null,
      sourceSetId: null,
      evidenceKind: "calibration_reference",
      confidence: "high",
    },
  },
  bench_press: {
    status: "available",
    basis: "plan_reference",
    label: "Suggested start: 140 lb",
    suggested: { ...emptySuggested, loadMode: "external_weight", loadValue: 140, loadUnit: "lb" },
    observed: null,
    provenance: {
      sourcePath: "docs/PROGRAM-BLOCK-1.md",
      sourceLine: 49,
      sourceDate: null,
      sourceSetId: null,
      evidenceKind: "calibration_reference",
      confidence: "high",
    },
  },
} as const satisfies Record<string, ExerciseBaseline>;
