export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type BlockStatus =
  | "not_started"
  | "in_progress"
  | "complete"
  | "partial"
  | "skipped"
  | "replaced";

export type BlockCategory = "main" | "later" | "optional";
export type LoadMode =
  | "bodyweight"
  | "added_weight"
  | "external_weight"
  | "machine_assistance"
  | "named_band_assistance"
  | "no_load";

export type ActivityType =
  | "warmup"
  | "exercise"
  | "intervals"
  | "run"
  | "sport"
  | "skill"
  | "class"
  | "check_in"
  | "flexibility"
  | "recovery"
  | "walk";

export interface BaselineValues {
  loadMode: LoadMode | null;
  loadValue: number | null;
  loadValueRange?: { min: number; max: number } | null;
  loadUnit: "lb" | "kg" | null;
  bandLabel: string | null;
  reps: number | null;
  leftReps: number | null;
  rightReps: number | null;
  rir: number | null;
}

export interface ExerciseBaseline {
  status: "available" | "missing";
  basis: "logged_actual" | "plan_reference" | "none";
  label: string;
  suggested: BaselineValues;
  observed: BaselineValues | null;
  provenance: {
    sourcePath: string | null;
    sourceLine: number | null;
    sourceDate: string | null;
    sourceSetId: number | null;
    evidenceKind: "logged_set" | "calibration_reference" | "prescribed_assistance";
    confidence: "high" | "medium" | "low";
  } | null;
}

export interface PrescriptionActivity {
  key: string;
  name: string;
  type: ActivityType;
  optional: boolean;
  sets?: { min: number; max: number };
  reps?: { min: number; max: number; perSide?: boolean };
  durationSeconds?: number | { min: number; max: number };
  rir?: { min: number; max: number };
  restSeconds?: number;
  loadReference?: {
    mode: LoadMode;
    value?: number;
    valueMax?: number;
    unit?: "lb" | "kg";
    label?: string;
  };
  baseline?: ExerciseBaseline;
  details?: Record<string, JsonValue>;
}

export interface SetEntry {
  id: number;
  blockId: string;
  exerciseKey: string;
  setNumber: number;
  loadMode: LoadMode;
  loadValue: number | null;
  loadUnit: "lb" | "kg" | null;
  bandLabel: string | null;
  reps: number | null;
  leftReps: number | null;
  rightReps: number | null;
  rir: number | null;
  restSeconds: number | null;
  details: Record<string, JsonValue>;
  completedAt: string | null;
}

export interface ActivityEntry {
  id: number;
  blockId: string;
  activityKey: string;
  status: BlockStatus;
  durationSeconds: number | null;
  details: Record<string, JsonValue>;
  completedAt: string | null;
}

export interface Replacement {
  activityType: string;
  durationSeconds?: number;
  note?: string;
}

export interface PreviousPerformance {
  date: string;
  status: BlockStatus;
  sets: SetEntry[];
  activities: ActivityEntry[];
}

export interface TrainingBlock {
  id: string;
  dayId: string;
  blockKey: string;
  name: string;
  kind: string;
  status: BlockStatus;
  category: BlockCategory;
  required: boolean;
  estimatedMinutes: number;
  summary: string;
  setupNotes?: string;
  startedAt: string | null;
  completedAt: string | null;
  note: string | null;
  replacement: Replacement | null;
  prescription: { activities: PrescriptionActivity[] };
  actual: { sets: SetEntry[]; activities: ActivityEntry[] };
  previousPerformance: PreviousPerformance | null;
  schedule: {
    role: "movable_bundle" | "date_bound" | "fixed_event";
    plannedDate: string;
    scheduledDate: string;
    adjusted: boolean;
  };
}

export interface ProgramSummary {
  id: string;
  name: string;
  version: string;
  startsOn: string;
  weekNumber: number;
  totalWeeks: number;
  isCalibration: boolean;
}

export interface TodayResponse {
  date: string;
  dayId: string;
  dayName: string;
  program: ProgramSummary;
  progress: { requiredCompleted: number; requiredTotal: number };
  mainBlock: TrainingBlock | null;
  laterBlocks: TrainingBlock[];
  optionalBlocks: TrainingBlock[];
  completedBlocks: TrainingBlock[];
  weekSchedule: WeekScheduleResponse;
}

export interface BlockMutationInput {
  action: "start" | "complete" | "partial" | "skip" | "replace";
  note?: string;
  replacement?: Replacement;
}

interface SetWriteFields {
  blockId?: string;
  exerciseKey?: string;
  setNumber?: number;
  loadMode?: LoadMode;
  loadValue?: number | null;
  loadUnit?: "lb" | "kg" | null;
  bandLabel?: string | null;
  reps?: number | null;
  leftReps?: number | null;
  rightReps?: number | null;
  rir?: number | null;
  restSeconds?: number | null;
  details?: Record<string, JsonValue>;
  completed?: boolean;
}

export type SetWriteInput = SetWriteFields & ({
  id: number;
} | {
  id?: never;
  blockId: string;
  exerciseKey: string;
  setNumber: number;
  loadMode: LoadMode;
});

export interface ActivityWriteInput {
  id?: number;
  blockId: string;
  activityKey: string;
  status: BlockStatus;
  durationSeconds?: number | null;
  details?: Record<string, JsonValue>;
  completed?: boolean;
}

export interface SetWriteResponse {
  set: SetEntry;
  prescribedRestSeconds: number | null;
  block: TrainingBlock;
}

export interface ActivityWriteResponse {
  activity: ActivityEntry;
  block: TrainingBlock;
}

export interface HistoryDay {
  date: string;
  dayName: string;
  programWeek: number;
  blocks: TrainingBlock[];
}

export interface HistoryResponse {
  days: HistoryDay[];
  nextOffset: number | null;
}

export interface WeeklyReportResponse {
  range: { from: string; to: string };
  program: ProgramSummary;
  requiredSummary: Record<BlockStatus, number> & { total: number };
  sessions: HistoryDay[];
  missingCalibrationFields: Array<{
    date: string;
    blockId: string;
    exerciseKey: string;
    setNumber: number;
    fields: string[];
  }>;
  symptomNotes: Array<{
    date: string;
    timing: string;
    severity: number | null;
    note: string | null;
  }>;
}

export interface WeekScheduleDay {
  date: string;
  dayName: string;
  focus: string;
  movableBundle: null | {
    originDate: string;
    originDayName: string;
    adjusted: boolean;
    mainBlockKey: string;
    name: string;
    blocks: Array<{ key: string; name: string; required: boolean }>;
  };
  anchoredBlocks: Array<{
    key: string;
    name: string;
    reason: "daily" | "fixed_event" | "linked_check_in";
  }>;
  canSwap: boolean;
  unavailableReason: null | "past_or_today" | "fixed_day" | "bundle_started";
}

export interface WeekScheduleResponse {
  program: ProgramSummary;
  weekStart: string;
  weekEnd: string;
  today: string;
  revision: number;
  days: WeekScheduleDay[];
  undo: null | {
    dates: [string, string];
    canUndo: boolean;
    unavailableReason: null | "past_or_today" | "bundle_started";
  };
}

export type WeekAdjustmentInput =
  | { action: "swap"; weekStart: string; fromDate: string; toDate: string; expectedRevision: number }
  | { action: "undo"; weekStart: string; expectedRevision: number };

export interface WeekAdjustmentResponse {
  schedule: WeekScheduleResponse;
  changedDates: [string, string];
}

export interface ApiError {
  error: { code: string; message: string; issues?: unknown };
}
