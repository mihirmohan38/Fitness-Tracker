/** Responses shared by the MCP endpoint and its discovery metadata. */
import { MISCONFIGURED_MESSAGE, type RuntimeMode } from "../runtime-mode";

export const plain = (status: number, message: string): Response => new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/**
 * Local mode has no sign-in, so there is nothing to authorize against: the
 * endpoint does not exist there. A deployment without a database serves nothing.
 */
export function modeGate(mode: RuntimeMode): Response | null {
  if (mode === "local") return plain(404, "Not found.");
  if (mode === "misconfigured") return plain(503, MISCONFIGURED_MESSAGE);
  return null;
}
