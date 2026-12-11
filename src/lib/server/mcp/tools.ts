/**
 * The MCP tools. Each `run` receives the profile id resolved from the verified
 * access token (never from tool arguments) and passes it as the first argument
 * of the one runtime read or write it wraps. No tool issues SQL of its own.
 * `tests/backend/profile-scope.test.ts` checks this file's calls statically.
 */
import type { CallToolResult, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { BlockOnePlan } from "@/data/block-1";
import { addCalendarDays, assertIsoDate, calendarDayName, calendarDaysBetween } from "@/lib/week-schedule";

import { PlanValidationError, validatePlan, WEEKDAYS } from "../plan-validation";
import type * as runtimeTrainingData from "../runtime-training-data";
import { planFormatText } from "./plan-format";
import { jsonResult, textResult } from "./results";

/** The runtime functions the tools may call. Injected so tests can record calls. */
export type McpRuntime = Pick<typeof runtimeTrainingData,
  "getToday" | "getTodayDate" | "getWeekSchedule" | "getHistory" | "getWeeklyReport" | "getProgram" | "publishProgram">;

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

const isValidDate = (value: string) => { try { assertIsoDate(value); return true; } catch { return false; } };
const isoDate = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a YYYY-MM-DD date").refine(isValidDate, "must be a real calendar date");
const planObject = z.record(z.string(), z.unknown()).describe("The complete plan as a JSON object, in the format returned by get_plan_format.");

const MAX_REPORT_DAYS = 14;

/** The Sunday that starts the calendar week containing `date`. */
function sundayOf(date: string): string {
  return addCalendarDays(date, -WEEKDAYS.indexOf(calendarDayName(date).toLowerCase() as (typeof WEEKDAYS)[number]));
}

function planSummary(plan: BlockOnePlan) {
  return {
    id: plan.id, name: plan.name, version: plan.version, startsOn: plan.startsOn, totalWeeks: plan.totalWeeks, timezone: plan.timezone,
    workoutsByDay: Object.fromEntries(WEEKDAYS.map((day) => [day, (plan.schedule[day] ?? []).map((block) => block.key)])),
    swappableDays: WEEKDAYS.filter((day) => plan.movement?.[day]?.length),
    rotations: (plan.rotations ?? []).map((rotation) => ({ day: rotation.day, variants: rotation.variants.map((block) => block.key) })),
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
    const start = weekStart ?? sundayOf(await runtime.getTodayDate(profileId));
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
  description: "Check a training plan against every rule save_plan enforces, without saving anything. Returns `{ valid: true, summary }` with the workouts on each weekday, the swappable days and the rotations, or `{ valid: false, issues }` listing every problem. Fix every issue and validate again before saving.",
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
  description: "Save a training plan for the person and make it their active plan at once. Before calling it: (1) call get_plan_format if you have not read it in this conversation; (2) call validate_plan and fix every issue; (3) show the person the plan, or what changed, in plain words and get their explicit confirmation to save it. Every revision needs a new `id` and a new `version`: saved plans never change, so different content under an existing `id` is refused with PLAN_CONFLICT. Days the person already recorded keep the plan they were trained under; untouched days from the later of `startsOn` and today follow the new plan. Returns the saved plan's id, name and version.",
  inputSchema: z.object({ plan: planObject }),
  annotations: SAVE,
  run: async ({ plan }, profileId, runtime) => {
    const { program } = await runtime.publishProgram(profileId, plan);
    return jsonResult({ saved: true, id: program.id, name: program.name, version: program.version, startsOn: program.startsOn, timezone: program.timezone });
  },
});

export const mcpTools: readonly McpTool[] = [
  getToday, getWeekSchedule, getHistory, getTrainingDay, getWeeklyReport, getProgram, getPlanFormat, validatePlanTool, savePlan,
];

export const MCP_TOOL_NAMES = mcpTools.map((tool) => tool.name);
