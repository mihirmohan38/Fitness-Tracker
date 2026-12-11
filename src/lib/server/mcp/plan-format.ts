/**
 * The plan format reference served by `get_plan_format`. Read from
 * docs/PLAN-FORMAT.md so the model always sees the document people read.
 * Vercel deploys the file with the MCP function because next.config.ts lists
 * it in `outputFileTracingIncludes` for the MCP route.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

let cached: string | null = null;

export function planFormatText(): string {
  cached ??= readFileSync(path.join(process.cwd(), "docs", "PLAN-FORMAT.md"), "utf8");
  return cached;
}
