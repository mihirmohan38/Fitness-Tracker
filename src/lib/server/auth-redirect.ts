/** Helpers shared by the sign-in actions and the auth callback. */

/** Accepts only same-site absolute paths, so `next` cannot become an open redirect. */
export function safeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  if (value.startsWith("/login") || value.startsWith("/auth/")) return "/";
  return value;
}

/**
 * The public origin used in sign-in links. SITE_URL is authoritative when set;
 * otherwise the request origin is used, which is correct for a single-domain
 * deployment and for local hosted-mode testing.
 */
export function siteOrigin(requestOrigin: string | null): string {
  const configured = process.env.SITE_URL?.replace(/\/+$/, "");
  if (configured) return configured;
  // On a deployment platform the origin must be configured, never inferred from a request header.
  if (requestOrigin && !process.env.VERCEL) return requestOrigin;
  throw new Error("SITE_URL is required to build sign-in links.");
}

/** The sign-in callback link sent by email or given to Google. Carries `next` so the person returns where they started. */
export function callbackUrl(origin: string, next: string): string {
  const url = new URL("/auth/callback", origin);
  if (next !== "/") url.searchParams.set("next", next);
  return url.toString();
}

/** The sign-in page with a message, keeping `next`. */
export function loginUrl(parameters: Record<string, string>, next: string): string {
  const query = new URLSearchParams(parameters);
  if (next !== "/") query.set("next", next);
  return `/login?${query.toString()}`;
}

/** Where the callback sends a signed-in person: `next`, path and query, on this site only. */
export function callbackDestination(requestUrl: URL, next: string | null): URL {
  const target = new URL(safeNextPath(next), requestUrl.origin);
  const destination = new URL(requestUrl.toString());
  destination.pathname = target.pathname;
  destination.search = target.search;
  destination.hash = "";
  return destination;
}
