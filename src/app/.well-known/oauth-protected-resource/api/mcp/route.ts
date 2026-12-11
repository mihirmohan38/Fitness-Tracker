/** OAuth protected resource metadata (RFC 9728) for /api/mcp. Advertised in the MCP endpoint's 401 challenge. */
import { protectedResourceMetadata, protectedResourceMetadataOptions } from "@/lib/server/mcp/metadata";

export const runtime = "nodejs";

export function GET(request: Request): Response {
  return protectedResourceMetadata(request);
}

export function OPTIONS(): Response {
  return protectedResourceMetadataOptions();
}
