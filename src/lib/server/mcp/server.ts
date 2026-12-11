/** Builds the MCP request handler: server identity, instructions and tool registration. */
import type { AuthInfo, CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "mcp-handler";

import { UnauthenticatedError } from "../current-user";
import * as runtimeTrainingData from "../runtime-training-data";
import { errorResult } from "./results";
import { mcpTools, type McpRuntime, type McpTool } from "./tools";

export const MCP_SERVER_INFO = { name: "training-log", version: "1.0.0" } as const;

export const MCP_INSTRUCTIONS = [
  "Training Log holds one person's training plan, the training they recorded in the Training Log app, and a few daily numbers: steps, food entries with calories and macros, and their daily targets.",
  "Use these tools to read their plan, schedule, history, weekly reviews and daily numbers; to write and save new training plans; and to record food, steps and targets when the person asks.",
  "All dates are YYYY-MM-DD calendar dates in the plan's time zone (the `timezone` in get_program); \"today\" means today in that zone.",
  "Report only what the tools return: never invent, estimate or fill in workouts, sets, loads, notes, steps or meals that are not in the data or that the person did not describe.",
  "Calories and macros you log from a description are estimates: say so, and ask about portion sizes when unsure.",
  "A day with no recorded numbers is unknown, not zero.",
  "This is not a food tracker or a medical service: do not give medical or dietary advice, and confirm targets with the person before saving them.",
  "Workouts are logged in the app, not through this server.",
  "Before save_plan, read get_plan_format, run validate_plan, and get the person's explicit confirmation.",
].join(" ");

/** The profile the verified access token belongs to. The only source of a user id for any tool. */
export function profileIdFrom(context: { http?: { authInfo?: AuthInfo } }): string {
  const profileId = context.http?.authInfo?.extra?.profileId;
  if (typeof profileId !== "string" || !profileId) throw new UnauthenticatedError();
  return profileId;
}

/** Resolves the profile, checks the arguments and runs the tool. Every failure becomes an `isError` result. */
export async function executeTool(tool: McpTool, args: unknown, resolveProfileId: () => string, runtime: McpRuntime): Promise<CallToolResult> {
  try {
    const profileId = resolveProfileId();
    return await tool.run(tool.inputSchema.parse(args), profileId, runtime);
  } catch (error) {
    return errorResult(error);
  }
}

export function registerMcpTools(server: McpServer, runtime: McpRuntime): void {
  for (const tool of mcpTools) {
    server.registerTool(
      tool.name,
      { title: tool.title, description: tool.description, inputSchema: tool.inputSchema, annotations: { title: tool.title, ...tool.annotations } },
      (args, context) => executeTool(tool, args, () => profileIdFrom(context), runtime),
    );
  }
}

/** A stateless Streamable HTTP handler. Authentication is applied by the caller (see ./http.ts). */
export function createTrainingMcpHandler(runtime: McpRuntime = runtimeTrainingData): (request: Request) => Promise<Response> {
  return createMcpHandler((server) => registerMcpTools(server, runtime), { serverInfo: MCP_SERVER_INFO, instructions: MCP_INSTRUCTIONS });
}
