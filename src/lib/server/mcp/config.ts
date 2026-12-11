/** Fixed locations and identifiers for the MCP server and its OAuth discovery. */
import { siteOrigin } from "../auth-redirect";
import { supabaseAuthConfig } from "../supabase-server";

/** The MCP endpoint, relative to the site origin. */
export const MCP_PATH = "/api/mcp";

/**
 * RFC 9728 metadata for the resource at MCP_PATH: the well-known prefix
 * inserted before the resource's path. Advertised in every 401 challenge.
 */
export const RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

/** The root form, which MCP clients try when a 401 carries no metadata URL. */
export const ROOT_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";

/** Requests larger than this are refused before the body is read. Matches POST /api/program. */
export const MAX_MCP_REQUEST_BYTES = 1_048_576;

/** Supabase Auth's issuer identifier: the value of `iss` in its tokens and of `issuer` in its metadata. */
export function supabaseIssuer(): string {
  return `${supabaseAuthConfig().url.replace(/\/+$/, "")}/auth/v1`;
}

/**
 * The public origin of this site. SITE_URL when set; on a developer machine
 * without it, the request's own origin. Throws on a deployment without SITE_URL.
 */
export function mcpOrigin(request: Request): string {
  return siteOrigin(new URL(request.url).origin);
}

/** The resource identifier clients request tokens for: the MCP endpoint's absolute URL. */
export function mcpResourceUrl(request: Request): string {
  return `${mcpOrigin(request)}${MCP_PATH}`;
}
