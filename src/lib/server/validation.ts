import { z } from "zod";

const details = z.record(z.string(), z.unknown()).optional();
const status = z.enum(["not_started", "in_progress", "complete", "partial", "skipped", "replaced"]);

export const blockMutationSchema = z.object({
  action: z.enum(["start", "complete", "partial", "skip", "replace"]),
  note: z.string().max(2_000).optional(),
  replacement: z.object({
    activityType: z.string().min(1).max(100),
    durationSeconds: z.number().int().nonnegative().optional(),
    note: z.string().max(2_000).optional(),
  }).optional(),
}).superRefine((value, context) => {
  if (value.action === "replace" && !value.replacement) context.addIssue({ code: "custom", message: "Replacement details are required.", path: ["replacement"] });
});

export const setWriteSchema = z.object({
  id: z.number().int().positive().optional(),
  blockId: z.string().min(1).optional(),
  exerciseKey: z.string().min(1).optional(),
  setNumber: z.number().int().positive().optional(),
  loadMode: z.enum(["bodyweight", "added_weight", "external_weight", "machine_assistance", "named_band_assistance", "no_load"]).optional(),
  loadValue: z.number().nonnegative().nullable().optional(),
  loadUnit: z.enum(["lb", "kg"]).nullable().optional(),
  bandLabel: z.string().max(100).nullable().optional(),
  reps: z.number().int().nonnegative().nullable().optional(),
  leftReps: z.number().int().nonnegative().nullable().optional(),
  rightReps: z.number().int().nonnegative().nullable().optional(),
  rir: z.number().min(0).max(10).nullable().optional(),
  restSeconds: z.number().int().nonnegative().nullable().optional(),
  details,
  completed: z.boolean().optional(),
}).superRefine((value, context) => {
  if (!value.id) {
    for (const key of ["blockId", "exerciseKey", "setNumber", "loadMode"] as const) {
      if (value[key] == null) context.addIssue({ code: "custom", message: `${key} is required for a new set.`, path: [key] });
    }
  }
  if (!value.id || value.completed === true) {
    if (value.loadMode && ["external_weight", "added_weight", "machine_assistance"].includes(value.loadMode)) {
      if (value.loadValue == null) context.addIssue({ code: "custom", message: "A numerical load is required for this load mode.", path: ["loadValue"] });
      if (!value.loadUnit) context.addIssue({ code: "custom", message: "A load unit is required for this load mode.", path: ["loadUnit"] });
    }
    if (value.loadMode === "named_band_assistance" && !value.bandLabel?.trim()) {
      context.addIssue({ code: "custom", message: "A nonblank band label is required for named band assistance.", path: ["bandLabel"] });
    }
  }
});

export const activityWriteSchema = z.object({
  id: z.number().int().positive().optional(),
  blockId: z.string().min(1),
  activityKey: z.string().min(1),
  status,
  durationSeconds: z.number().int().nonnegative().nullable().optional(),
  details,
  completed: z.boolean().optional(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const weekAdjustmentSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("swap"),
    weekStart: isoDate,
    fromDate: isoDate,
    toDate: isoDate,
    expectedRevision: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal("undo"),
    weekStart: isoDate,
    expectedRevision: z.number().int().nonnegative(),
  }),
]);
