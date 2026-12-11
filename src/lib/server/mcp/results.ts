/** Shapes tool results. Errors use the same codes and wording as the HTTP API. */
import type { CallToolResult } from "@modelcontextprotocol/server";
import { ZodError } from "zod";

import { apiError } from "../api";

/** Compact JSON as text for every client, and the same object as structured content for clients that read it. */
export function jsonResult(data: object): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data as Record<string, unknown> };
}

export function textResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

interface ToolErrorBody {
  code: string;
  message: string;
  issues?: unknown;
}

const inputIssues = (error: ZodError): string[] =>
  error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message.replace(/\.$/, "")}.`);

/**
 * Maps any thrown error to `isError: true` with `{ code, message, issues? }`.
 * Uses the API's own mapping, so unknown errors are logged on the server and
 * reported as INTERNAL_ERROR without their message, stack or SQL.
 */
export async function errorResult(error: unknown): Promise<CallToolResult> {
  const body: ToolErrorBody = error instanceof ZodError
    ? { code: "INVALID_INPUT", message: "The tool input is invalid.", issues: inputIssues(error) }
    : ((await apiError(error).json()) as { error: ToolErrorBody }).error;
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body) }] };
}
