import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { AuthInfo } from "@modelcontextprotocol/server";

import { customPlanInput } from "../fixtures/custom-plan";

/**
 * Drives the MCP endpoint through the protocol (initialize, tools/list,
 * tools/call) against local SQLite. Only token verification is stubbed: the
 * request still passes the bearer-auth gate, and tools reach the real runtime.
 */

const TOKEN = "test-access-token";
const PROFILE_ID = "00000000-0000-4000-8000-000000000001";

let nextId = 1;

async function setup() {
  const directory = mkdtempSync(join(tmpdir(), "training-log-mcp-"));
  process.env.TRAINING_LOG_DB_PATH = join(directory, "test.db");
  process.env.TRAINING_LOG_TEST_TODAY = "2026-12-13";
  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  delete process.env.SITE_URL;
  const { initializeDatabase } = await import("@/db/init");
  initializeDatabase();
  const { handleMcpRequest } = await import("@/lib/server/mcp/http");
  const { createTrainingMcpHandler } = await import("@/lib/server/mcp/server");
  const handler = createTrainingMcpHandler();
  const verified: Array<string | undefined> = [];
  const verifyToken = async (token: string | undefined): Promise<AuthInfo | undefined> => {
    verified.push(token);
    return token === TOKEN ? { token, clientId: "test-client", scopes: [], extra: { profileId: PROFILE_ID } } : undefined;
  };
  const send = (method: string, params: Record<string, unknown> = {}, token: string | null = TOKEN) => handleMcpRequest(
    new Request("http://localhost/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(method === "initialize" ? {} : { "mcp-protocol-version": "2025-06-18" }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
    { mode: () => "hosted", verifyToken, handler },
  );
  return { send, verified };
}

/** Reads a JSON-RPC response sent either as JSON or as a single SSE message. */
async function rpc(response: Response): Promise<{ result?: Record<string, unknown>; error?: unknown }> {
  assert.equal(response.status, 200);
  const text = await response.text();
  const data = (response.headers.get("content-type") ?? "").includes("text/event-stream")
    ? text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6)).join("")
    : text;
  return JSON.parse(data);
}

interface ToolResult { isError?: boolean; content: Array<{ type: string; text: string }>; structuredContent?: Record<string, unknown> }

async function callTool(send: Awaited<ReturnType<typeof setup>>["send"], name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  const { result, error } = await rpc(await send("tools/call", { name, arguments: args }));
  assert.equal(error, undefined);
  return result as unknown as ToolResult;
}

test("an MCP client initializes, lists the tools, reads the plan and saves a new one", async () => {
  try {
    const { send, verified } = await setup();

    const unauthorized = await send("initialize", {}, null);
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers.get("www-authenticate") ?? "", /resource_metadata="http:\/\/localhost\/\.well-known\/oauth-protected-resource\/api\/mcp"/);
    assert.equal((await send("initialize", {}, "wrong-token")).status, 401);

    const initialized = await rpc(await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
    const info = initialized.result as { serverInfo: { name: string }; instructions: string; capabilities: { tools?: unknown } };
    assert.equal(info.serverInfo.name, "training-log");
    assert.ok(info.capabilities.tools);
    assert.match(info.instructions, /time zone/);
    assert.match(info.instructions, /never invent/);

    const listed = (await rpc(await send("tools/list"))).result as { tools: Array<{ name: string; annotations?: { readOnlyHint?: boolean }; inputSchema: { properties?: Record<string, unknown> } }> };
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
      "delete_food_entry", "get_daily_numbers", "get_food_entries",
      "get_history", "get_plan_format", "get_program", "get_today", "get_training_day",
      "get_week_schedule", "get_weekly_report", "log_food", "save_plan", "set_daily_targets", "set_steps",
      "update_food_entry", "validate_plan",
    ]);
    const savePlan = listed.tools.find((tool) => tool.name === "save_plan")!;
    assert.equal(savePlan.annotations?.readOnlyHint, false);
    assert.deepEqual(Object.keys(savePlan.inputSchema.properties ?? {}), ["plan"]);
    const writing = new Set(["save_plan", "log_food", "update_food_entry", "delete_food_entry", "set_steps", "set_daily_targets"]);
    for (const tool of listed.tools.filter((candidate) => !writing.has(candidate.name))) assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
    for (const tool of listed.tools.filter((candidate) => writing.has(candidate.name))) assert.equal(tool.annotations?.readOnlyHint, false, tool.name);

    const program = await callTool(send, "get_program");
    assert.notEqual(program.isError, true);
    const before = JSON.parse(program.content[0].text) as { program: { id: string } };
    assert.deepEqual(program.structuredContent, before);
    assert.notEqual(before.program.id, customPlanInput.id);

    // Neither checking nor refusing a plan writes anything.
    const checked = await callTool(send, "validate_plan", { plan: { ...customPlanInput, id: "Not Valid" } });
    assert.equal(JSON.parse(checked.content[0].text).valid, false);
    const refused = await callTool(send, "save_plan", { plan: { ...customPlanInput, startsOn: "2026-12-14" } });
    assert.equal(refused.isError, true);
    const refusal = JSON.parse(refused.content[0].text);
    assert.equal(refusal.code, "INVALID_PLAN");
    assert.ok(refusal.issues.some((issue: string) => /startsOn/.test(issue)), JSON.stringify(refusal.issues));
    assert.equal(JSON.parse((await callTool(send, "get_program")).content[0].text).program.id, before.program.id);

    const badDate = await callTool(send, "get_today", { date: "2026-02-30" });
    assert.equal(badDate.isError, true);

    const saved = await callTool(send, "save_plan", { plan: customPlanInput });
    assert.notEqual(saved.isError, true, saved.content[0].text);
    assert.deepEqual(JSON.parse(saved.content[0].text), {
      saved: true, id: customPlanInput.id, name: customPlanInput.name, version: customPlanInput.version,
      startsOn: customPlanInput.startsOn, timezone: customPlanInput.timezone,
    });
    assert.equal(JSON.parse((await callTool(send, "get_program")).content[0].text).program.id, customPlanInput.id);

    const today = await callTool(send, "get_today", { date: "2026-12-14" });
    assert.notEqual(today.isError, true, today.content[0].text);
    assert.equal(JSON.parse(today.content[0].text).date, "2026-12-14");

    const conflict = await callTool(send, "save_plan", { plan: { ...customPlanInput, name: "Changed under the same id" } });
    assert.equal(conflict.isError, true);
    assert.equal(JSON.parse(conflict.content[0].text).code, "PLAN_CONFLICT");

    const format = await callTool(send, "get_plan_format");
    assert.match(format.content[0].text, /^# Training plan format/);

    assert.deepEqual(verified.slice(0, 3), [undefined, "wrong-token", TOKEN]);
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
});

test("an MCP client records food, steps and targets and reads the day's numbers back", async () => {
  try {
    const { send } = await setup();
    await rpc(await send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }));

    const targets = await callTool(send, "set_daily_targets", { steps: 10_000, calories: 2200, protein_g: 150 });
    assert.notEqual(targets.isError, true, targets.content[0].text);
    const logged = await callTool(send, "log_food", { label: "Porridge", calories: 350, protein_g: 12.5, carbs_g: 55, fat_g: 8 });
    assert.notEqual(logged.isError, true, logged.content[0].text);
    const entry = JSON.parse(logged.content[0].text) as { id: number; date: string };
    assert.equal(entry.date, "2026-12-13");
    await callTool(send, "log_food", { label: "Salmon and rice", calories: 650, protein_g: 40, carbs_g: 70, fat_g: 20.5 });
    const steps = await callTool(send, "set_steps", { steps: 7200 });
    assert.deepEqual(JSON.parse(steps.content[0].text), { date: "2026-12-13", steps: 7200, source: "assistant" });

    const numbers = JSON.parse((await callTool(send, "get_daily_numbers", { from: "2026-12-13", to: "2026-12-13" })).content[0].text);
    assert.deepEqual(numbers.days, [{ date: "2026-12-13", steps: 7200, stepsSource: "assistant", nutrition: { calories: 1000, proteinG: 52.5, carbsG: 125, fatG: 28.5, entryCount: 2 } }]);
    assert.equal(numbers.targets.steps, 10_000);

    const removed = await callTool(send, "delete_food_entry", { id: entry.id });
    assert.notEqual(removed.isError, true, removed.content[0].text);
    const entries = JSON.parse((await callTool(send, "get_food_entries", { date: "2026-12-13" })).content[0].text);
    assert.deepEqual(entries.entries.map((item: { label: string }) => item.label), ["Salmon and rice"]);

    const tooFar = await callTool(send, "set_steps", { date: "2026-12-20", steps: 1 });
    assert.equal(tooFar.isError, true);
    assert.equal(JSON.parse(tooFar.content[0].text).code, "DATE_OUT_OF_RANGE");
  } finally {
    delete process.env.TRAINING_LOG_TEST_TODAY;
  }
});
