import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import type { CallToolResult } from "@modelcontextprotocol/server";

import nextConfig from "../../next.config";
import { BeforeProgramStartError, NoActiveProgramError, PlanConflictError } from "@/lib/server/api";
import { MCP_PATH } from "@/lib/server/mcp/config";
import { executeTool, profileIdFrom } from "@/lib/server/mcp/server";
import { MCP_TOOL_NAMES, mcpTools, type McpRuntime } from "@/lib/server/mcp/tools";
import { PlanValidationError } from "@/lib/server/plan-validation";

import { customPlanInput } from "../fixtures/custom-plan";
import { queuePlanInput } from "../fixtures/queue-plan";

const PROFILE = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-16"; // a Wednesday

type Call = [name: keyof McpRuntime, ...args: unknown[]];

/** Records every runtime call; each function answers with `responses[name]` or a marker. */
function fakeRuntime(responses: Partial<Record<keyof McpRuntime, (...args: unknown[]) => unknown>> = {}): { runtime: McpRuntime; calls: Call[] } {
  const calls: Call[] = [];
  const fn = (name: keyof McpRuntime) => async (...args: unknown[]) => {
    calls.push([name, ...args]);
    const respond = responses[name];
    return respond ? respond(...args) : { from: name };
  };
  const runtime = {
    getToday: fn("getToday"),
    getTodayDate: async (...args: unknown[]) => { calls.push(["getTodayDate", ...args]); return TODAY; },
    getWeekSchedule: fn("getWeekSchedule"),
    getHistory: fn("getHistory"),
    getWeeklyReport: fn("getWeeklyReport"),
    getProgram: fn("getProgram"),
    publishProgram: fn("publishProgram"),
  } as unknown as McpRuntime;
  return { runtime, calls };
}

function tool(name: string) {
  const found = mcpTools.find((candidate) => candidate.name === name);
  assert.ok(found, `no tool named ${name}`);
  return found;
}

async function call(name: string, args: Record<string, unknown>, runtime: McpRuntime): Promise<CallToolResult> {
  return executeTool(tool(name), args, () => PROFILE, runtime);
}

const json = (result: CallToolResult) => JSON.parse((result.content[0] as { text: string }).text);

async function refused(name: string, args: Record<string, unknown>): Promise<void> {
  const { runtime, calls } = fakeRuntime();
  const result = await call(name, args, runtime);
  assert.equal(result.isError, true, `${name} accepted ${JSON.stringify(args)}`);
  assert.equal(json(result).code, "INVALID_INPUT");
  assert.deepEqual(calls, [], `${name} reached the repository with ${JSON.stringify(args)}`);
}

/** Tools that write, and the one whose writes remove data. Every other tool is read-only. */
const WRITING_TOOLS = ["save_plan", "log_food", "update_food_entry", "delete_food_entry", "set_steps", "set_daily_targets"];
const DESTRUCTIVE_TOOLS = ["delete_food_entry"];
/** Logging the same meal twice records two meals. */
const NON_IDEMPOTENT_TOOLS = ["log_food"];

test("the server offers exactly the sixteen tools, with honest annotations", () => {
  assert.deepEqual([...MCP_TOOL_NAMES].sort(), [
    "delete_food_entry", "get_daily_numbers", "get_food_entries",
    "get_history", "get_plan_format", "get_program", "get_today", "get_training_day",
    "get_week_schedule", "get_weekly_report", "log_food", "save_plan", "set_daily_targets", "set_steps",
    "update_food_entry", "validate_plan",
  ]);
  assert.deepEqual(mcpTools.map((candidate) => candidate.name), [...MCP_TOOL_NAMES]);
  for (const candidate of mcpTools) {
    assert.ok(candidate.description.length > 80, `${candidate.name} needs a description a model can act on`);
    assert.equal(candidate.annotations.destructiveHint, DESTRUCTIVE_TOOLS.includes(candidate.name), candidate.name);
    assert.equal(candidate.annotations.openWorldHint, false, candidate.name);
    assert.equal(candidate.annotations.idempotentHint, !NON_IDEMPOTENT_TOOLS.includes(candidate.name), candidate.name);
    assert.equal(candidate.annotations.readOnlyHint, !WRITING_TOOLS.includes(candidate.name), candidate.name);
  }
});

test("no tool accepts a user id, email or profile from the model", () => {
  for (const candidate of mcpTools) {
    const keys = Object.keys(candidate.inputSchema.shape);
    assert.deepEqual(keys.filter((key) => /user|email|profile|account|owner/i.test(key)), [], candidate.name);
  }
});

test("save_plan tells the model to check the format, validate, use a new id and version, and get confirmation", () => {
  const description = tool("save_plan").description;
  assert.match(description, /get_plan_format/);
  assert.match(description, /validate_plan/);
  assert.match(description, /new `id`/);
  assert.match(description, /`version`/);
  assert.match(description, /confirm/i);
});

test("get_today defaults to today in the plan's time zone and passes the profile first", async () => {
  const { runtime, calls } = fakeRuntime();
  assert.deepEqual(json(await call("get_today", {}, runtime)), { from: "getToday" });
  assert.deepEqual(calls, [["getTodayDate", PROFILE], ["getToday", PROFILE, TODAY]]);

  const explicit = fakeRuntime();
  await call("get_today", { date: "2026-12-20" }, explicit.runtime);
  assert.deepEqual(explicit.calls, [["getToday", PROFILE, "2026-12-20"]]);

  for (const date of ["2026-13-01", "2026-02-30", "12/01/2026", "today", ""]) await refused("get_today", { date });
});

test("get_week_schedule defaults to the week containing today and refuses a weekStart that is not a Sunday", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("get_week_schedule", {}, runtime);
  assert.deepEqual(calls, [["getTodayDate", PROFILE], ["getWeekSchedule", PROFILE, "2026-12-13"]]);

  const explicit = fakeRuntime();
  await call("get_week_schedule", { weekStart: "2026-12-20" }, explicit.runtime);
  assert.deepEqual(explicit.calls, [["getWeekSchedule", PROFILE, "2026-12-20"]]);

  await refused("get_week_schedule", { weekStart: "2026-12-21" });
  await refused("get_week_schedule", { weekStart: "2026-12-32" });
});

test("get_history pages most recent first, capped at 50 days", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("get_history", {}, runtime);
  await call("get_history", { limit: 50, offset: 100 }, runtime);
  assert.deepEqual(calls, [["getHistory", PROFILE, { limit: 10, offset: 0 }], ["getHistory", PROFILE, { limit: 50, offset: 100 }]]);
  for (const args of [{ limit: 0 }, { limit: 51 }, { limit: 2.5 }, { offset: -1 }, { offset: "1" }]) await refused("get_history", args);
});

test("get_training_day reads one recorded day and says plainly when nothing was recorded", async () => {
  const day = { date: "2026-12-14", blocks: [] };
  const { runtime, calls } = fakeRuntime({ getHistory: (_profile, input) => ({ days: (input as { date: string }).date === day.date ? [day] : [], nextOffset: null }) });
  assert.deepEqual(json(await call("get_training_day", { date: day.date }, runtime)), { date: day.date, recorded: true, day });
  const empty = json(await call("get_training_day", { date: "2026-12-15" }, runtime));
  assert.equal(empty.recorded, false);
  assert.equal(empty.day, null);
  assert.deepEqual(calls, [["getHistory", PROFILE, { date: day.date }], ["getHistory", PROFILE, { date: "2026-12-15" }]]);
  await refused("get_training_day", {});
  await refused("get_training_day", { date: "yesterday" });
});

test("get_weekly_report accepts 1 to 14 days in order", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("get_weekly_report", { from: "2026-12-13", to: "2026-12-13" }, runtime);
  await call("get_weekly_report", { from: "2026-12-13", to: "2026-12-26" }, runtime);
  assert.deepEqual(calls, [["getWeeklyReport", PROFILE, "2026-12-13", "2026-12-13"], ["getWeeklyReport", PROFILE, "2026-12-13", "2026-12-26"]]);
  await refused("get_weekly_report", { from: "2026-12-13", to: "2026-12-27" });
  await refused("get_weekly_report", { from: "2026-12-14", to: "2026-12-13" });
  await refused("get_weekly_report", { from: "2026-12-13" });
});

test("get_program returns the active plan and its rotations", async () => {
  const { runtime, calls } = fakeRuntime({ getProgram: () => ({ program: { id: "p" }, lowerVariants: [{ key: "x" }], rotations: [{ day: "wednesday", variants: [] }] }) });
  assert.deepEqual(json(await call("get_program", {}, runtime)), { program: { id: "p" }, rotations: [{ day: "wednesday", variants: [] }] });
  assert.deepEqual(calls, [["getProgram", PROFILE]]);
});

test("get_plan_format serves PLAN-FORMAT.md exactly, and the MCP function ships the file", async () => {
  const { runtime, calls } = fakeRuntime();
  const result = await call("get_plan_format", {}, runtime);
  const served = (result.content[0] as { text: string }).text;
  assert.equal(served, readFileSync(path.join(process.cwd(), "docs", "PLAN-FORMAT.md"), "utf8"));
  assert.deepEqual(calls, []);
  // Vercel only deploys files the route's trace includes; docs/ is not traced on its own.
  assert.deepEqual(nextConfig.outputFileTracingIncludes?.[MCP_PATH], ["./docs/PLAN-FORMAT.md"]);
});

test("validate_plan reports issues or a summary and never touches the repository", async () => {
  const { runtime, calls } = fakeRuntime();
  const invalid = await call("validate_plan", { plan: { id: "Bad Id", schedule: {} } }, runtime);
  assert.notEqual(invalid.isError, true);
  const report = json(invalid);
  assert.equal(report.valid, false);
  assert.ok(report.issues.length > 0);
  assert.ok(report.issues.some((issue: string) => issue.startsWith("id:")));

  const valid = json(await call("validate_plan", { plan: customPlanInput }, runtime));
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.summary, {
    id: customPlanInput.id, name: customPlanInput.name, version: customPlanInput.version, startsOn: customPlanInput.startsOn,
    totalWeeks: 8, timezone: "Asia/Singapore",
    workoutsByDay: { sunday: [], monday: ["push", "mobility"], tuesday: [], wednesday: ["pull_heavy"], thursday: [], friday: ["legs"], saturday: ["mobility"] },
    swappableDays: ["monday", "wednesday", "friday"],
    rotations: [{ day: "wednesday", variants: ["pull_heavy", "pull_volume", "pull_speed"] }],
  });
  const queue = json(await call("validate_plan", { plan: queuePlanInput }, runtime));
  assert.deepEqual(queue.summary.queue, ["push", "pull", "legs"], "a queue plan's summary lists its queue in order");
  assert.deepEqual(queue.summary.swappableDays, []);
  assert.deepEqual(calls, []);
  await refused("validate_plan", {});
  await refused("validate_plan", { plan: "not an object" });
});

test("save_plan saves for the verified profile and reports what was saved", async () => {
  const { runtime, calls } = fakeRuntime({ publishProgram: () => ({ program: { ...customPlanInput, extra: "ignored" }, lowerVariants: [], rotations: [] }) });
  assert.deepEqual(json(await call("save_plan", { plan: customPlanInput }, runtime)), {
    saved: true, id: customPlanInput.id, name: customPlanInput.name, version: customPlanInput.version,
    startsOn: customPlanInput.startsOn, timezone: customPlanInput.timezone,
  });
  assert.deepEqual(calls, [["publishProgram", PROFILE, customPlanInput]]);
});

test("save_plan returns validation issues and conflicts as tool errors in the API's words", async () => {
  const invalid = fakeRuntime({ publishProgram: () => { throw new PlanValidationError(["id: must be lowercase."]); } });
  const refusedPlan = await call("save_plan", { plan: { id: "X" } }, invalid.runtime);
  assert.equal(refusedPlan.isError, true);
  assert.deepEqual(json(refusedPlan), { code: "INVALID_PLAN", message: "The plan is invalid: id: must be lowercase.", issues: ["id: must be lowercase."] });

  const conflict = fakeRuntime({ publishProgram: () => { throw new PlanConflictError("ppl-v1"); } });
  const conflicted = await call("save_plan", { plan: customPlanInput }, conflict.runtime);
  assert.equal(conflicted.isError, true);
  assert.equal(json(conflicted).code, "PLAN_CONFLICT");
  assert.match(json(conflicted).message, /save the change under a new id/);
});

test("domain errors become short tool errors and nothing internal leaks", async () => {
  const cases: Array<[Error, string]> = [
    [new NoActiveProgramError(), "NO_PROGRAM"],
    [new BeforeProgramStartError(), "BEFORE_PROGRAM_START"],
    [new Error("weekStart must be a Sunday in the active program."), "BAD_REQUEST"],
    [new Error("Weekly report range must be 1 to 14 days."), "BAD_REQUEST"],
    [new Error("connect ECONNREFUSED 10.0.0.1:5432"), "SERVICE_UNAVAILABLE"],
  ];
  for (const [error, code] of cases) {
    const { runtime } = fakeRuntime({ getProgram: () => { throw error; } });
    const result = await call("get_program", {}, runtime);
    assert.equal(result.isError, true);
    assert.equal(json(result).code, code, error.message);
  }
  const internal = new Error('relation "programs" does not exist at select plan_json from programs');
  const { runtime } = fakeRuntime({ getProgram: () => { throw internal; } });
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await call("get_program", {}, runtime);
    const text = (result.content[0] as { text: string }).text;
    assert.equal(json(result).code, "INTERNAL_ERROR");
    assert.doesNotMatch(text, /relation|select|programs|at /);
  } finally {
    console.error = originalError;
  }
});

test("a call without a verified profile is refused before any read", async () => {
  const { runtime, calls } = fakeRuntime();
  const result = await executeTool(tool("get_program"), {}, () => profileIdFrom({}), runtime);
  assert.equal(result.isError, true);
  assert.equal(json(result).code, "UNAUTHENTICATED");
  assert.deepEqual(calls, []);
  assert.equal(profileIdFrom({ http: { authInfo: { token: "t", clientId: "c", scopes: [], extra: { profileId: PROFILE } } } }), PROFILE);
  assert.throws(() => profileIdFrom({ http: { authInfo: { token: "t", clientId: "c", scopes: [], extra: { profileId: 7 } } } }));
});
