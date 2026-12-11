/**
 * Remote MCP server (Streamable HTTP, stateless). Authorization, tools and
 * profile scoping live in src/lib/server/mcp; see docs/MCP.md.
 *
 * Only POST is exported: the server keeps no sessions, so the transport's GET
 * stream and DELETE are not offered and Next.js answers them with 405.
 */
import { handleMcpRequest } from "@/lib/server/mcp/http";

export const runtime = "nodejs";

export function POST(request: Request): Promise<Response> {
  return handleMcpRequest(request);
}
