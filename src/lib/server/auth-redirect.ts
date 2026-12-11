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
