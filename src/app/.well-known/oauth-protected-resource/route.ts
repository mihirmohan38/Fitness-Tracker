/**
 * Root form of the protected resource metadata. MCP clients fall back to it
 * when a 401 carries no metadata URL. Describes the same resource, /api/mcp.
 */
import { protectedResourceMetadata, protectedResourceMetadataOptions } from "@/lib/server/mcp/metadata";

export const runtime = "nodejs";

export function GET(request: Request): Response {
  return protectedResourceMetadata(request);
}

export function OPTIONS(): Response {
  return protectedResourceMetadataOptions();
}
