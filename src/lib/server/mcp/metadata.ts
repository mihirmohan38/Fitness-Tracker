/**
 * OAuth protected resource metadata (RFC 9728) for the MCP endpoint. Kept
 * apart from the endpoint so the discovery routes do not load the tools.
 */
import { metadataCorsOptionsRequestHandler, protectedResourceHandler } from "mcp-handler";

import { runtimeMode, type RuntimeMode } from "../runtime-mode";
import { mcpResourceUrl, supabaseIssuer } from "./config";
import { modeGate, plain } from "./gate";

/** RFC 9728 metadata: the resource is the MCP endpoint, and Supabase Auth is its only authorization server. */
export function protectedResourceMetadata(request: Request, mode: () => RuntimeMode = runtimeMode): Response {
  const refused = modeGate(mode());
  if (refused) return refused;
  try {
    return protectedResourceHandler({ authServerUrls: [supabaseIssuer()], resourceUrl: mcpResourceUrl(request) })(request);
  } catch (error) {
    console.error("MCP metadata is not configured", error instanceof Error ? error.message : "unknown error");
    return plain(503, "The MCP server is not configured.");
  }
}

export const protectedResourceMetadataOptions: () => Response = metadataCorsOptionsRequestHandler();
