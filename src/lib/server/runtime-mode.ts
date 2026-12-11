/**
 * How this process stores data and whether it requires sign-in. Dependency-free
 * so the proxy, the route helpers, and the repository selector agree.
 *
 * - "hosted": DATABASE_URL is set. Postgres, sign-in required.
 * - "local": no DATABASE_URL on a developer machine. SQLite, one implicit
 *   profile, no sign-in.
 * - "misconfigured": no DATABASE_URL on a deployment platform. Refuse to serve
 *   rather than fall back to the unauthenticated local mode on a public URL.
 */
export type RuntimeMode = "hosted" | "local" | "misconfigured";

export function runtimeMode(env: Record<string, string | undefined> = process.env): RuntimeMode {
  if (env.DATABASE_URL) return "hosted";
  return env.VERCEL ? "misconfigured" : "local";
}

/**
 * Fixed id of the profile that owns rows created before profiles existed. It is
 * also the single implicit profile in local SQLite mode.
 */
export const FIRST_PROFILE_ID = "00000000-0000-4000-8000-000000000001";

export const MISCONFIGURED_MESSAGE = "This deployment is not configured: DATABASE_URL is missing.";

/** Session cookies are unreadable by scripts, and HTTPS-only outside local development. */
export function sessionCookieOptions(env: Record<string, string | undefined> = process.env): { httpOnly: true; sameSite: "lax"; secure: boolean; path: "/" } {
  return { httpOnly: true, sameSite: "lax", secure: env.NODE_ENV === "production", path: "/" };
}
