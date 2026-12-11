/**
 * Verifies the bearer token on an MCP request and resolves the profile it acts
 * for. The token is a Supabase Auth access token issued through Supabase's
 * OAuth 2.1 server; the resolved profile id is the only user id any tool sees.
 */
import { OAuthError, OAuthErrorCode, type AuthInfo } from "@modelcontextprotocol/server";
import { AuthUnknownError, createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";

import { findProfileByAuthUser, type Profile } from "../profiles";
import { supabaseAuthConfig } from "../supabase-server";
import { supabaseIssuer } from "./config";

export type JwtClaims = Record<string, unknown>;

export interface AccessTokenDependencies {
  /** Supabase Auth's issuer, `${SUPABASE_URL}/auth/v1`. */
  issuer: string;
  /** Checks the signature and expiry. Returns the claims, or null when the token is not valid. */
  verifyJwt: (token: string) => Promise<JwtClaims | null>;
  findProfile: (authUserId: string) => Promise<Profile | null>;
  /** Seconds since the epoch. */
  now: () => number;
}

/** What a tool reads from the verified request. Set only by verifyAccessToken. */
export interface McpAuthExtra extends Record<string, unknown> {
  profileId: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const invalid = (message: string) => new OAuthError(OAuthErrorCode.InvalidToken, message);

const unavailable = () => new OAuthError(OAuthErrorCode.ServerError, "The service is temporarily unavailable. Try again.");

/** Supabase could not be reached or failed: not a verdict on the token. */
const isOutage = (error: unknown) => isAuthRetryableFetchError(error) || error instanceof AuthUnknownError;

/**
 * Verifies the signature and expiry with Supabase's published signing keys
 * (fetched once per instance and cached), or, for a project still signing with
 * a shared secret, by asking Supabase Auth. Uses a client with no session
 * storage, so it never reads or writes cookies. Throws a server_error
 * OAuthError when Supabase is unreachable, so an outage is not reported as an
 * invalid token and clients keep their credentials.
 */
export function supabaseJwtVerifier(options: { url: string; key: string; fetch?: typeof fetch }): (token: string) => Promise<JwtClaims | null> {
  const client = createClient(options.url, options.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(options.fetch ? { global: { fetch: options.fetch } } : {}),
  });
  return async (token) => {
    let result: Awaited<ReturnType<typeof client.auth.getClaims>>;
    try {
      result = await client.auth.getClaims(token);
    } catch (error) {
      if (isOutage(error)) throw unavailable();
      // A token that cannot be decoded at all.
      return null;
    }
    if (result.error && isOutage(result.error)) {
      console.error("MCP token verification could not reach Supabase", result.error.name);
      throw unavailable();
    }
    return result.error || !result.data?.claims ? null : (result.data.claims as JwtClaims);
  };
}

function checkClaims(claims: JwtClaims, dependencies: AccessTokenDependencies): { sub: string; clientId: string; exp: number; scopes: string[] } {
  const { iss, sub, role, exp, client_id: clientId, scope } = claims;
  if (typeof exp !== "number" || exp <= dependencies.now()) throw invalid("The access token has expired.");
  if (iss !== dependencies.issuer) throw invalid("The access token was not issued by this site's sign-in service.");
  if (typeof sub !== "string" || !UUID.test(sub)) throw invalid("The access token does not name a user.");
  if (role !== "authenticated") throw invalid("The access token is not for a signed-in user.");
  // Supabase adds client_id only to tokens issued through its OAuth server, so
  // a browser session token copied from a cookie is refused here.
  if (typeof clientId !== "string" || !clientId) throw invalid("The access token was not issued to an authorized app.");
  return { sub, clientId, exp, scopes: typeof scope === "string" ? scope.split(" ").filter(Boolean) : [] };
}

/**
 * Returns undefined when no token was sent (the caller answers 401), the
 * verified identity for a valid token of an invited person, and otherwise
 * throws an OAuthError: invalid_token (401) or server_error (500).
 */
export async function verifyAccessToken(token: string | undefined, dependencies: AccessTokenDependencies): Promise<AuthInfo | undefined> {
  if (!token) return undefined;
  const claims = await dependencies.verifyJwt(token);
  if (!claims) throw invalid("The access token is invalid or has expired.");
  const { sub, clientId, exp, scopes } = checkClaims(claims, dependencies);

  let profile: Profile | null;
  try {
    profile = await dependencies.findProfile(sub);
  } catch (error) {
    console.error("MCP profile lookup failed", error instanceof Error ? error.message : "unknown error");
    throw unavailable();
  }
  if (!profile) throw invalid("This account has not been invited.");

  const extra: McpAuthExtra = { profileId: profile.id };
  return { token, clientId, scopes, expiresAt: exp, extra };
}

let hostedDependencies: AccessTokenDependencies | null = null;

/** Production wiring. Built once per instance so the signing keys stay cached between requests. */
export function hostedAccessTokenDependencies(): AccessTokenDependencies {
  if (!hostedDependencies) {
    const { url, key } = supabaseAuthConfig();
    hostedDependencies = {
      issuer: supabaseIssuer(),
      verifyJwt: supabaseJwtVerifier({ url, key }),
      findProfile: (authUserId) => findProfileByAuthUser(authUserId),
      now: () => Math.floor(Date.now() / 1000),
    };
  }
  return hostedDependencies;
}
