import assert from "node:assert/strict";
import test from "node:test";

import type { CallToolResult } from "@modelcontextprotocol/server";

import { DateOutOfRangeError } from "@/lib/server/api";
import { MCP_INSTRUCTIONS, executeTool } from "@/lib/server/mcp/server";
import { mcpTools, type McpRuntime } from "@/lib/server/mcp/tools";

const PROFILE = "11111111-1111-4111-8111-111111111111";
const TODAY = "2026-12-16";

type Call = [name: keyof McpRuntime, ...args: unknown[]];

function fakeRuntime(responses: Partial<Record<keyof McpRuntime, (...args: unknown[]) => unknown>> = {}): { runtime: McpRuntime; calls: Call[] } {
  const calls: Call[] = [];
  const names: Array<keyof McpRuntime> = ["getDailyNumbers", "getFoodEntries", "addFoodEntry", "updateFoodEntry", "deleteFoodEntry", "setSteps", "setTargets"];
  const runtime = {
    ...Object.fromEntries(names.map((name) => [name, async (...args: unknown[]) => {
      calls.push([name, ...args]);
      const respond = responses[name];
      return respond ? respond(...args) : { from: name };
    }])),
    getTodayDate: async (...args: unknown[]) => { calls.push(["getTodayDate", ...args]); return TODAY; },
  } as unknown as McpRuntime;
  return { runtime, calls };
}

const tool = (name: string) => {
  const found = mcpTools.find((candidate) => candidate.name === name);
  assert.ok(found, `no tool named ${name}`);
  return found;
};
const call = (name: string, args: Record<string, unknown>, runtime: McpRuntime): Promise<CallToolResult> => executeTool(tool(name), args, () => PROFILE, runtime);
const json = (result: CallToolResult) => JSON.parse((result.content[0] as { text: string }).text);

async function refused(name: string, args: Record<string, unknown>): Promise<void> {
  const { runtime, calls } = fakeRuntime();
  const result = await call(name, args, runtime);
  assert.equal(result.isError, true, `${name} accepted ${JSON.stringify(args)}`);
  assert.equal(json(result).code, "INVALID_INPUT");
  assert.deepEqual(calls, [], `${name} reached the repository with ${JSON.stringify(args)}`);
}

test("get_daily_numbers defaults to the seven days ending today and is read-only", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("get_daily_numbers", {}, runtime);
  assert.deepEqual(calls, [["getTodayDate", PROFILE], ["getDailyNumbers", PROFILE, { from: "2026-12-10", to: TODAY }]]);

  const explicit = fakeRuntime();
  await call("get_daily_numbers", { from: "2026-12-01", to: "2026-12-14" }, explicit.runtime);
  await call("get_daily_numbers", { to: "2026-12-20" }, explicit.runtime);
  assert.deepEqual(explicit.calls, [["getDailyNumbers", PROFILE, { from: "2026-12-01", to: "2026-12-14" }], ["getDailyNumbers", PROFILE, { from: "2026-12-14", to: "2026-12-20" }]]);

  const fromOnly = fakeRuntime();
  await call("get_daily_numbers", { from: "2026-12-12" }, fromOnly.runtime);
  assert.deepEqual(fromOnly.calls, [["getTodayDate", PROFILE], ["getDailyNumbers", PROFILE, { from: "2026-12-12", to: TODAY }]]);

  await refused("get_daily_numbers", { from: "2026-12-01", to: "2026-12-15" });
  await refused("get_daily_numbers", { from: "2026-12-14", to: "2026-12-13" });
  await refused("get_daily_numbers", { from: "2026-02-30", to: "2026-03-01" });
  assert.equal(tool("get_daily_numbers").annotations.readOnlyHint, true);
});

test("get_food_entries reads one day's entries, today by default", async () => {
  const { runtime, calls } = fakeRuntime({ getFoodEntries: () => [{ id: 1 }] });
  assert.deepEqual(json(await call("get_food_entries", {}, runtime)), { date: TODAY, entries: [{ id: 1 }] });
  await call("get_food_entries", { date: "2026-12-01" }, runtime);
  assert.deepEqual(calls, [["getTodayDate", PROFILE], ["getFoodEntries", PROFILE, TODAY], ["getFoodEntries", PROFILE, "2026-12-01"]]);
  await refused("get_food_entries", { date: "yesterday" });
  assert.equal(tool("get_food_entries").annotations.readOnlyHint, true);
});

test("log_food records one entry for the verified profile, with the date left to the repository when omitted", async () => {
  const { runtime, calls } = fakeRuntime({ addFoodEntry: (_profile, input) => ({ id: 7, ...(input as object) }) });
  const result = await call("log_food", { label: "Greek yoghurt", calories: 150, protein_g: 15, carbs_g: 8.5, fat_g: 4 }, runtime);
  assert.notEqual(result.isError, true);
  assert.equal(json(result).id, 7);
  await call("log_food", { date: "2026-12-15", label: "Pasta", calories: 700, protein_g: 25, carbs_g: 110, fat_g: 15.5 }, runtime);
  assert.deepEqual(calls, [
    ["addFoodEntry", PROFILE, { label: "Greek yoghurt", calories: 150, proteinG: 15, carbsG: 8.5, fatG: 4 }],
    ["addFoodEntry", PROFILE, { date: "2026-12-15", label: "Pasta", calories: 700, proteinG: 25, carbsG: 110, fatG: 15.5 }],
  ]);
  for (const args of [
    { label: "", calories: 1, protein_g: 0, carbs_g: 0, fat_g: 0 },
    { label: "x", calories: 1.5, protein_g: 0, carbs_g: 0, fat_g: 0 },
    { label: "x", calories: 1, protein_g: 0.25, carbs_g: 0, fat_g: 0 },
    { label: "x", calories: 1, protein_g: 0, carbs_g: 0 },
    { label: "x", calories: 1, protein_g: 0, carbs_g: 0, fat_g: 0, photo: "data:" },
  ]) await refused("log_food", args);
  const annotations = tool("log_food").annotations;
  assert.deepEqual(annotations, { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
});

test("log_food tells the model to estimate honestly, one entry per item described, never invent meals, and ask about portions", () => {
  const description = tool("log_food").description;
  assert.match(description, /estimate/i);
  assert.match(description, /say .*estimates?/i);
  assert.match(description, /one entry per meal or item/i);
  assert.match(description, /never invent/i);
  assert.match(description, /portion/i);
  assert.match(description, /ask/i);
});

test("update_food_entry and delete_food_entry correct one entry; delete is destructive", async () => {
  const { runtime, calls } = fakeRuntime({ deleteFoodEntry: (_profile, id) => ({ deleted: true, id }) });
  await call("update_food_entry", { id: 4, calories: 500, fat_g: 12.5 }, runtime);
  await call("update_food_entry", { id: 4, date: "2026-12-15", label: "Wrap" }, runtime);
  assert.deepEqual(json(await call("delete_food_entry", { id: 4 }, runtime)), { deleted: true, id: 4 });
  assert.deepEqual(calls, [
    ["updateFoodEntry", PROFILE, 4, { calories: 500, fatG: 12.5 }],
    ["updateFoodEntry", PROFILE, 4, { date: "2026-12-15", label: "Wrap" }],
    ["deleteFoodEntry", PROFILE, 4],
  ]);
  await refused("update_food_entry", { id: 4 });
  await refused("update_food_entry", { calories: 4 });
  await refused("update_food_entry", { id: 0, calories: 4 });
  await refused("update_food_entry", { id: 4, calories: null });
  await refused("delete_food_entry", { id: -1 });
  await refused("delete_food_entry", { id: "4" });
  assert.equal(tool("delete_food_entry").annotations.destructiveHint, true);
  assert.equal(tool("update_food_entry").annotations.readOnlyHint, false);
  const notFound = fakeRuntime({ deleteFoodEntry: () => { throw new Error("Food entry not found."); } });
  const missing = await call("delete_food_entry", { id: 99 }, notFound.runtime);
  assert.equal(missing.isError, true);
  assert.equal(json(missing).code, "NOT_FOUND");
});

test("set_steps records steps as the assistant's", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("set_steps", { steps: 8400 }, runtime);
  await call("set_steps", { date: "2026-12-15", steps: 0 }, runtime);
  assert.deepEqual(calls, [
    ["setSteps", PROFILE, { steps: 8400, source: "assistant" }],
    ["setSteps", PROFILE, { date: "2026-12-15", steps: 0, source: "assistant" }],
  ]);
  for (const args of [{ steps: -1 }, { steps: 200_001 }, { steps: 1.5 }, {}, { steps: 1, source: "manual" }]) await refused("set_steps", args);
  const outOfRange = fakeRuntime({ setSteps: () => { throw new DateOutOfRangeError(); } });
  const result = await call("set_steps", { date: "2027-01-01", steps: 1 }, outOfRange.runtime);
  assert.equal(result.isError, true);
  assert.equal(json(result).code, "DATE_OUT_OF_RANGE");
});

test("set_daily_targets saves only the targets given, clears with null, and tells the model to confirm first", async () => {
  const { runtime, calls } = fakeRuntime();
  await call("set_daily_targets", { steps: 10_000, protein_g: 150 }, runtime);
  await call("set_daily_targets", { calories: null }, runtime);
  assert.deepEqual(calls, [["setTargets", PROFILE, { steps: 10_000, proteinG: 150 }], ["setTargets", PROFILE, { calories: null }]]);
  for (const args of [{}, { steps: -1 }, { calories: 20_001 }, { fat_g: 2001 }, { carbs_g: 1.5 }, { water_l: 2 }]) await refused("set_daily_targets", args);
  const description = tool("set_daily_targets").description;
  assert.match(description, /confirm/i);
  assert.match(description, /medical|dietary/i);
});

test("the server instructions describe the daily numbers without dropping the existing rules", () => {
  assert.match(MCP_INSTRUCTIONS, /food/i);
  assert.match(MCP_INSTRUCTIONS, /steps/i);
  assert.match(MCP_INSTRUCTIONS, /targets/i);
  assert.match(MCP_INSTRUCTIONS, /estimates/i);
  assert.match(MCP_INSTRUCTIONS, /never invent/);
  assert.match(MCP_INSTRUCTIONS, /Workouts are logged in the app/);
});

test("the consent screen tells the person an approved app can record food, steps and targets", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync("src/app/oauth/consent/page.tsx", "utf8");
  assert.match(page, /Read your training data\./);
  assert.match(page, /Save training plans\./);
  assert.match(page, /Record food, steps and daily targets\./);
  assert.match(page, /Log or change workouts, or see anyone else&apos;s data\./);
});
