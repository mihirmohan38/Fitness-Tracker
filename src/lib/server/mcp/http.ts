/**
 * HTTP entry point for the MCP endpoint. The route file only delegates here,
 * so the gates below are tested without Next.js.
 */
import type { AuthInfo } from "@modelcontextprotocol/server";
import { withMcpAuth } from "mcp-handler";

import { runtimeMode, type RuntimeMode } from "../runtime-mode";
import { MAX_MCP_REQUEST_BYTES, mcpOrigin, RESOURCE_METADATA_PATH } from "./config";
import { modeGate, plain } from "./gate";
import { createTrainingMcpHandler } from "./server";
import { hostedAccessTokenDependencies, verifyAccessToken } from "./token";

export interface McpRouteDependencies {
  mode: () => RuntimeMode;
  verifyToken: (token: string | undefined) => Promise<AuthInfo | undefined>;
  handler: (request: Request) => Promise<Response>;
}

let hostedHandler: ((request: Request) => Promise<Response>) | null = null;

const defaults: McpRouteDependencies = {
  mode: runtimeMode,
  verifyToken: (token) => verifyAccessToken(token, hostedAccessTokenDependencies()),
  handler: (request) => (hostedHandler ??= createTrainingMcpHandler())(request),
};

export async function handleMcpRequest(request: Request, dependencies: McpRouteDependencies = defaults): Promise<Response> {
  const refused = modeGate(dependencies.mode());
  if (refused) return refused;
  if (Number(request.headers.get("content-length") ?? 0) > MAX_MCP_REQUEST_BYTES) return plain(413, "The request body is too large.");

  let origin: string;
  try {
    origin = mcpOrigin(request);
  } catch (error) {
    console.error("MCP is not configured", error instanceof Error ? error.message : "unknown error");
    return plain(503, "The MCP server is not configured: SITE_URL is missing.");
  }
  const authorized = withMcpAuth(dependencies.handler, (_request, token) => dependencies.verifyToken(token), {
    required: true,
    resourceUrl: origin,
    resourceMetadataPath: RESOURCE_METADATA_PATH,
  });
  return authorized(request);
}
