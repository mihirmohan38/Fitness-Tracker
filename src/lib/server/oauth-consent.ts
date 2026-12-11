/**
 * The consent step of Supabase Auth's OAuth 2.1 server: Supabase sends the
 * browser to /oauth/consent?authorization_id=…, and this decides what the
 * page shows and where the browser goes next. Kept free of Next.js so it is
 * tested without a request.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** The part of `supabase.auth.oauth` the consent page uses. */
export type OAuthConsentApi = Pick<SupabaseClient["auth"]["oauth"], "getAuthorizationDetails" | "approveAuthorization" | "denyAuthorization">;

export type ConsentView =
  | { kind: "invalid" }
  | { kind: "redirect"; url: string }
  | { kind: "consent"; authorizationId: string; clientName: string; redirectHost: string; redirectUri: string; email: string };

export type ConsentDecision = "approve" | "deny";

/**
 * supabase-js puts the id into the request path unencoded, so only a plain
 * token is passed on: no slashes, dots, query or percent signs.
 */
const AUTHORIZATION_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function parseAuthorizationId(value: unknown): string | null {
  return typeof value === "string" && AUTHORIZATION_ID.test(value) ? value : null;
}

/** Supabase builds these URLs; refuse anything a browser would run as script. */
function safeRedirect(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const { protocol } = new URL(value);
    return ["javascript:", "data:", "vbscript:", "file:", "blob:"].includes(protocol) ? null : value;
  } catch {
    return null;
  }
}

const MAX_CLIENT_NAME = 60;

/**
 * With dynamic registration anyone chooses the name, so it is shown as plain,
 * bounded text: no control or bidirectional-override characters.
 */
function clientName(value: unknown): string {
  const cleaned = typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim() : "";
  if (!cleaned) return "An unnamed app";
  return cleaned.length > MAX_CLIENT_NAME ? `${cleaned.slice(0, MAX_CLIENT_NAME - 1)}…` : cleaned;
}

/** Host of the app's callback, or its scheme for an app that uses a custom one. */
function redirectHost(redirectUri: string): string {
  try {
    const url = new URL(redirectUri);
    return url.host || url.protocol.replace(/:$/, "");
  } catch {
    return redirectUri;
  }
}

export async function loadConsent(authorizationId: string | null, api: OAuthConsentApi): Promise<ConsentView> {
  if (!authorizationId) return { kind: "invalid" };
  const { data, error } = await api.getAuthorizationDetails(authorizationId);
  if (error || !data) return { kind: "invalid" };
  // Consent was given before: Supabase answers with the redirect alone.
  if (!("authorization_id" in data)) {
    const url = safeRedirect(data.redirect_url);
    return url ? { kind: "redirect", url } : { kind: "invalid" };
  }
  return {
    kind: "consent",
    authorizationId: data.authorization_id,
    clientName: clientName(data.client?.name),
    redirectHost: redirectHost(data.redirect_uri),
    redirectUri: data.redirect_uri,
    email: data.user?.email ?? "",
  };
}

/** Records the decision with Supabase. Returns the URL to send the browser to, or null when Supabase refused. */
export async function decideConsent(authorizationId: string, decision: ConsentDecision, api: OAuthConsentApi): Promise<string | null> {
  const options = { skipBrowserRedirect: true };
  const { data, error } = decision === "approve"
    ? await api.approveAuthorization(authorizationId, options)
    : await api.denyAuthorization(authorizationId, options);
  if (error || !data) return null;
  return safeRedirect(data.redirect_url);
}
