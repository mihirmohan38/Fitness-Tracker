/**
 * The MCP tools. Each `run` receives the profile id resolved from the verified
 * access token (never from tool arguments) and passes it as the first argument
 * of the one runtime read or write it wraps. No tool issues SQL of its own.
 * `tests/backend/profile-scope.test.ts` checks this file's calls statically.
 */
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { BlockOnePlan } from "@/data/block-1";
import { addCalendarDays, assertIsoDate, calendarDayName, calendarDaysBetween, sundayOnOrBefore } from "@/lib/week-schedule";

import {
  DAILY_LIMITS, entryCaloriesSchema, foodEntryIdSchema, foodLabelSchema, macroGramsSchema, stepsCountSchema, targetCaloriesSchema, targetMacroGramsSchema,
} from "../daily-numbers/validation";
import { PlanValidationError, validatePlan, WEEKDAYS } from "../plan-validation";
import type * as runtimeTrainingData from "../runtime-training-data";
import { planFormatText } from "./plan-format";
import { jsonResult, textResult } from "./results";

/** The runtime functions the tools may call. Injected so tests can record calls. */
export type McpRuntime = Pick<typeof runtimeTrainingData,
  "getToday" | "getTodayDate" | "getWeekSchedule" | "getHistory" | "getWeeklyReport" | "getProgram" | "publishProgram"
  | "getDailyNumbers" | "getFoodEntries" | "addFoodEntry" | "updateFoodEntry" | "deleteFoodEntry" | "setSteps" | "setTargets">;

export interface McpTool<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  inputSchema: S;
  annotations: Required<Omit<ToolAnnotations, "title">>;
  run: (args: z.output<S>, profileId: string, runtime: McpRuntime) => Promise<CallToolResult>;
}

const defineTool = <S extends z.ZodObject>(tool: McpTool<S>): McpTool => tool as unknown as McpTool;

const READ: McpTool["annotations"] = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Saving the same plan twice changes nothing; recorded training is never rewritten. */
const SAVE: McpTool["annotations"] = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

/** Changes one day's numbers; repeating the call leaves the same state. */
const RECORD: McpTool["annotations"] = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
/** Each call adds an entry, so repeating it records the meal twice. */
const LOG: McpTool["annotations"] = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
/** Removes an entry. */
const REMOVE: McpTool["annotations"] = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const isValidDate = (value: string) => { try { assertIsoDate(value); return true; } catch { return false; } };
const isoDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a YYYY-MM-DD date").refine(isValidDate, "must be a real calendar date");
const planObject = z.record(z.string(), z.unknown()).describe("The complete plan as a JSON object, in the format returned by get_plan_format.");

const MAX_REPORT_DAYS = 14;

/** The Sunday that starts the calendar week containing `date`. */
function planSummary(plan: BlockOnePlan) {
  return {
    id: plan.id, name: plan.name, version: plan.version, startsOn: plan.startsOn, totalWeeks: plan.totalWeeks, timezone: plan.timezone,
    workoutsByDay: Object.fromEntries(WEEKDAYS.map((day) => [day, (plan.schedule[day] ?? []).map((block) => block.key)])),
    swappableDays: WEEKDAYS.filter((day) => plan.movement?.[day]?.length),
    rotations: (plan.rotations ?? []).map((rotation) => ({ day: rotation.day, variants: rotation.variants.map((block) => block.key) })),
    ...(plan.queue ? { queue: plan.queue.map((block) => block.key) } : {}),
    ...(plan.extras ? { extras: plan.extras.map((block) => block.key) } : {}),
  };
}

const getToday = defineTool({
  name: "get_today",
  title: "Get a training day",
  description: "Get one day of the person's training: the workouts planned for it (the next main workout, later and optional workouts, and completed ones) with their prescriptions and anything already recorded, required-work progress, and the week schedule around it. Omit `date` for today in the plan's time zone. Fails with NO_PROGRAM when the person has no saved plan, and BEFORE_PROGRAM_START for a date before the plan starts.",
  inputSchema: z.object({ date: isoDate().describe("Day to read, YYYY-MM-DD. Defaults to today in the plan's time zone.").optional() }),
  annotations: READ,
  run: async ({ date }, profileId, runtime) => {
    const day = date ?? await runtime.getTodayDate(profileId);
    return jsonResult(await runtime.getToday(profileId, day));
  },
});

const getWeekSchedule = defineTool({
  name: "get_week_schedule",
  title: "Get a week's schedule",
  description: "Get one program week (Sunday to Saturday): each day's workouts, which days can be swapped with another day this week and why the others cannot, and any swap already made. This server cannot make swaps; the person does that in the app. Omit `weekStart` for the current week.",
  inputSchema: z.object({
    weekStart: isoDate()
      .refine((value) => !isValidDate(value) || calendarDayName(value) === "Sunday", "must be a Sunday").describe("The Sunday that starts the week, YYYY-MM-DD. Defaults to the current week.").optional(),
  }),
  annotations: READ,
  run: async ({ weekStart }, profileId, runtime) => {
    const start = weekStart ?? sundayOnOrBefore(await runtime.getTodayDate(profileId));
    return jsonResult(await runtime.getWeekSchedule(profileId, start));
  },
});

const getHistory = defineTool({
  name: "get_history",
  title: "List recorded training",
  description: "List the days on which the person recorded training, most recent first. Each day has its workouts with status, logged sets (load, reps, RIR, rest), activities and notes. Page with `limit` (1-50, default 10) and `offset`; `nextOffset` is the offset of the next page, or null at the end. This is the only record of past training: never guess or add sessions it does not return.",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(50).default(10).describe("Days to return, 1-50."),
    offset: z.number().int().min(0).max(10_000).default(0).describe("Days to skip, from the most recent."),
  }),
  annotations: READ,
  run: async ({ limit, offset }, profileId, runtime) => jsonResult(await runtime.getHistory(profileId, { limit, offset })),
});

const getTrainingDay = defineTool({
  name: "get_training_day",
  title: "Get one recorded day",
  description: "Get everything recorded on one date: its workouts and their status, every logged set and activity, notes, and the prescription it was trained under. Returns `recorded: false` and `day: null` when nothing was recorded that day; use get_today to see what was planned.",
  inputSchema: z.object({ date: isoDate().describe("The date, YYYY-MM-DD.") }),
  annotations: READ,
  run: async ({ date }, profileId, runtime) => {
    const { days } = await runtime.getHistory(profileId, { date });
    const day = days[0] ?? null;
    return jsonResult({ date, recorded: day !== null, day });
  },
});

const getWeeklyReport = defineTool({
  name: "get_weekly_report",
  title: "Summarize a period",
  description: "Summarize training from `from` to `to` (inclusive, 1 to 14 days): how much required work was complete, partial, skipped or not started; each day's sessions; logged sets missing fields the plan asks for, such as RIR; and symptom notes. Use it for weekly reviews.",
  inputSchema: z.object({
    from: isoDate().describe("First day, YYYY-MM-DD."),
    to: isoDate().describe("Last day, YYYY-MM-DD, at most 13 days after `from`."),
  }).superRefine(({ from, to }, context) => {
    if (!isValidDate(from) || !isValidDate(to)) return;
    const span = calendarDaysBetween(from, to);
    if (span < 0) context.addIssue({ code: "custom", message: "must not be before `from`", path: ["to"] });
    if (span >= MAX_REPORT_DAYS) context.addIssue({ code: "custom", message: `the period must be at most ${MAX_REPORT_DAYS} days`, path: ["to"] });
  }),
  annotations: READ,
  run: async ({ from, to }, profileId, runtime) => jsonResult(await runtime.getWeeklyReport(profileId, from, to)),
});

const getProgram = defineTool({
  name: "get_program",
  title: "Get the active plan",
  description: "Get the person's active training plan as JSON, in the format get_plan_format describes, with its rotations. Start from this when revising the plan: change it, give it a new `id` and `version`, validate it, then save it.",
  inputSchema: z.object({}),
  annotations: READ,
  run: async (_args, profileId, runtime) => {
    const { program, rotations } = await runtime.getProgram(profileId);
    return jsonResult({ program, rotations });
  },
});

const getPlanFormat = defineTool({
  name: "get_plan_format",
  title: "Get the plan format",
  description: "Get the full reference for the training plan JSON format: every field, the rules the validator enforces, how revisions work, a complete example, and the validation messages. Read it before writing or changing a plan.",
  inputSchema: z.object({}),
  annotations: READ,
  run: async () => textResult(planFormatText()),
});

const validatePlanTool = defineTool({
  name: "validate_plan",
  title: "Check a plan",
  description: "Check a training plan against every rule save_plan enforces, without saving anything. Returns `{ valid: true, summary }` with the plan's `startsOn` (filled in when the plan leaves it out), the workouts on each weekday, the swappable days, the rotations, for a queue plan the queue in order, and any extras, or `{ valid: false, issues }` listing every problem. Fix every issue and validate again before saving.",
  inputSchema: z.object({ plan: planObject }),
  annotations: READ,
  run: async ({ plan }) => {
    try {
      return jsonResult({ valid: true, summary: planSummary(validatePlan(plan)) });
    } catch (error) {
      if (error instanceof PlanValidationError) return jsonResult({ valid: false, issues: error.issues });
      throw error;
    }
  },
});

const savePlan = defineTool({
  name: "save_plan",
  title: "Save a plan",
  description: "Save a training plan for the person and make it their active plan at once. Before calling it: (1) call get_plan_format if you have not read it in this conversation; (2) call validate_plan and fix every issue; (3) show the person the plan, or what changed, in plain words and get their explicit confirmation to save it. Every revision needs a new `id` and a new `version`: saved plans never change, so different content under an existing `id` is refused with PLAN_CONFLICT. Leave out `startsOn` to start the plan on the day it is saved. Days the person already recorded keep the plan they were trained under; untouched days from the later of `startsOn` and today follow the new plan. Returns the saved plan's id, name, version, startsOn and time zone.",
  inputSchema: z.object({ plan: planObject }),
  annotations: SAVE,
  run: async ({ plan }, profileId, runtime) => {
    const { program } = await runtime.publishProgram(profileId, plan);
    return jsonResult({ saved: true, id: program.id, name: program.name, version: program.version, startsOn: program.startsOn, timezone: program.timezone });
  },
});

// ---------------------------------------------------------------------------
// Daily numbers: steps, food and targets. See docs/DAILY-NUMBERS.md.
// ---------------------------------------------------------------------------

const writeDate = (what: string) => isoDate().describe(`The day ${what}, YYYY-MM-DD. Defaults to today in the plan's time zone. At most 1 day after today and 400 days before it.`).optional();
const grams = (nutrient: string) => macroGramsSchema.describe(`${nutrient} in grams (0-${DAILY_LIMITS.maxEntryMacroGrams}, at most one decimal place). An estimate unless the person gave the number.`);
const atLeastOne = (fields: string[]) => (args: Record<string, unknown>) => fields.some((field) => args[field] !== undefined);
/** Only the fields the model gave, renamed from the tool's snake_case to the repository's names. */
function given<T extends Record<string, unknown>>(args: T, names: Partial<Record<keyof T, string>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(names).filter(([key]) => args[key] !== undefined).map(([key, name]) => [name, args[key]]));
}
const FOOD_FIELDS = { date: "date", label: "label", calories: "calories", protein_g: "proteinG", carbs_g: "carbsG", fat_g: "fatG" } as const;
const TARGET_FIELDS = { steps: "steps", calories: "calories", protein_g: "proteinG", carbs_g: "carbsG", fat_g: "fatG" } as const;

const getDailyNumbers = defineTool({
  name: "get_daily_numbers",
  title: "Get daily numbers",
  description: "Get the person's daily numbers for 1 to 14 days: steps (and who recorded them: the person, an assistant, or their iPhone automation), food totals (calories, protein, carbs and fat summed from that day's entries, with the entry count) and their daily targets. Days with nothing recorded are returned with nulls; report them as not recorded, not as zero. Omit both dates for the 7 days ending today; give only `to` for the 7 days ending then.",
  inputSchema: z.object({
    from: isoDate().describe("First day, YYYY-MM-DD. Defaults to 6 days before `to`.").optional(),
    to: isoDate().describe("Last day, YYYY-MM-DD, at most 13 days after `from`. Defaults to today.").optional(),
  }).superRefine(({ from, to }, context) => {
    if (!from || !to || !isValidDate(from) || !isValidDate(to)) return;
    const span = calendarDaysBetween(from, to);
    if (span < 0) context.addIssue({ code: "custom", message: "must not be before `from`", path: ["to"] });
    if (span >= DAILY_LIMITS.maxRangeDays) context.addIssue({ code: "custom", message: `the period must be at most ${DAILY_LIMITS.maxRangeDays} days`, path: ["to"] });
  }),
  annotations: READ,
  run: async ({ from, to }, profileId, runtime) => {
    const end = to ?? await runtime.getTodayDate(profileId);
    return jsonResult(await runtime.getDailyNumbers(profileId, { from: from ?? addCalendarDays(end, -6), to: end }));
  },
});

const getFoodEntries = defineTool({
  name: "get_food_entries",
  title: "List a day's food",
  description: "List the food entries logged on one day, oldest first, each with its `id`, label, calories and protein, carbs and fat in grams. Use the `id` with update_food_entry or delete_food_entry to correct an entry. Omit `date` for today in the plan's time zone.",
  inputSchema: z.object({ date: isoDate().describe("The day, YYYY-MM-DD. Defaults to today.").optional() }),
  annotations: READ,
  run: async ({ date }, profileId, runtime) => {
    const day = date ?? await runtime.getTodayDate(profileId);
    return jsonResult({ date: day, entries: await runtime.getFoodEntries(profileId, day) });
  },
});

const logFood = defineTool({
  name: "log_food",
  title: "Log food",
  description: "Record one food entry for the person: a short label with calories and protein, carbs and fat in grams. Log one entry per meal or item as the person describes it. Estimate honestly from what they told you and say plainly that the numbers are estimates. Never invent meals the person did not mention, and never log food they only said they might eat. If you are unsure about the portion size, ask before logging. Returns the saved entry with its `id`. Calling it twice records the food twice.",
  inputSchema: z.object({
    date: writeDate("the food was eaten"),
    label: foodLabelSchema.describe(`What was eaten, in the person's words, 1-${DAILY_LIMITS.maxLabelLength} characters, for example "Chicken burrito, large".`),
    calories: entryCaloriesSchema.describe(`Calories (kcal), a whole number 0-${DAILY_LIMITS.maxEntryCalories}. An estimate unless the person gave the number.`),
    protein_g: grams("Protein"),
    carbs_g: grams("Carbohydrate"),
    fat_g: grams("Fat"),
  }).strict(),
  annotations: LOG,
  run: async (args, profileId, runtime) => jsonResult(await runtime.addFoodEntry(profileId, given(args, FOOD_FIELDS))),
});

const updateFoodEntry = defineTool({
  name: "update_food_entry",
  title: "Correct a food entry",
  description: "Correct one food entry the person logged, by its `id` from get_food_entries or log_food: change only the fields given (date, label, calories, protein_g, carbs_g, fat_g). Use it when the person corrects a portion or a number. Returns the corrected entry.",
  inputSchema: z.object({
    id: foodEntryIdSchema.describe("The entry's id."),
    date: writeDate("the food was eaten"),
    label: foodLabelSchema.describe("New label.").optional(),
    calories: entryCaloriesSchema.describe("New calories (kcal), a whole number.").optional(),
    protein_g: grams("Protein").optional(),
    carbs_g: grams("Carbohydrate").optional(),
    fat_g: grams("Fat").optional(),
  }).strict().refine(atLeastOne(Object.keys(FOOD_FIELDS)), "give at least one field to change"),
  annotations: RECORD,
  run: async ({ id, ...change }, profileId, runtime) => jsonResult(await runtime.updateFoodEntry(profileId, id, given(change, FOOD_FIELDS))),
});

const deleteFoodEntry = defineTool({
  name: "delete_food_entry",
  title: "Delete a food entry",
  description: "Delete one food entry by its `id` from get_food_entries or log_food, for example one logged twice or by mistake. The day's totals change at once. Confirm with the person before deleting anything they did not ask you to remove.",
  inputSchema: z.object({ id: foodEntryIdSchema.describe("The entry's id.") }).strict(),
  annotations: REMOVE,
  run: async ({ id }, profileId, runtime) => jsonResult(await runtime.deleteFoodEntry(profileId, id)),
});

const setSteps = defineTool({
  name: "set_steps",
  title: "Record steps",
  description: "Record the person's step count for one day, as a number they told you. It replaces that day's count (it does not add to it). Their iPhone automation may also record steps each evening and replace this. Never guess a step count.",
  inputSchema: z.object({
    date: writeDate("the steps were walked"),
    steps: stepsCountSchema.describe(`The day's total steps, a whole number 0-${DAILY_LIMITS.maxSteps}.`),
  }).strict(),
  annotations: RECORD,
  run: async ({ date, steps }, profileId, runtime) => jsonResult(await runtime.setSteps(profileId, { ...(date ? { date } : {}), steps, source: "assistant" })),
});

const setDailyTargets = defineTool({
  name: "set_daily_targets",
  title: "Set daily targets",
  description: "Save the person's daily targets: steps, calories, and protein, carbs and fat in grams. Only the targets given change; give a target as null to remove it. Confirm the exact numbers with the person before saving. Use the targets they choose: do not invent targets or give medical or dietary advice; suggest they ask a doctor or dietitian if they want one set for them. Returns all targets.",
  inputSchema: z.object({
    steps: stepsCountSchema.nullable().describe("Daily steps target, or null to remove it.").optional(),
    calories: targetCaloriesSchema.nullable().describe(`Daily calories target (kcal, 0-${DAILY_LIMITS.maxTargetCalories}), or null to remove it.`).optional(),
    protein_g: targetMacroGramsSchema.nullable().describe("Daily protein target in whole grams, or null to remove it.").optional(),
    carbs_g: targetMacroGramsSchema.nullable().describe("Daily carbohydrate target in whole grams, or null to remove it.").optional(),
    fat_g: targetMacroGramsSchema.nullable().describe("Daily fat target in whole grams, or null to remove it.").optional(),
  }).strict().refine(atLeastOne(Object.keys(TARGET_FIELDS)), "give at least one target"),
  annotations: RECORD,
  run: async (args, profileId, runtime) => jsonResult(await runtime.setTargets(profileId, given(args, TARGET_FIELDS))),
});

export const mcpTools: readonly McpTool[] = [
  getToday, getWeekSchedule, getHistory, getTrainingDay, getWeeklyReport, getProgram, getPlanFormat, validatePlanTool, savePlan,
  getDailyNumbers, getFoodEntries, logFood, updateFoodEntry, deleteFoodEntry, setSteps, setDailyTargets,
];

export const MCP_TOOL_NAMES = mcpTools.map((tool) => tool.name);
