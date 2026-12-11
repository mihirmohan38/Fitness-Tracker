/** Server-side Supabase Auth client. Keys stay on the server; the browser only holds session cookies. */
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { sessionCookieOptions } from "./runtime-mode";

export function supabaseAuthConfig(): { url: string; key: string } {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are required for sign-in.");
  return { url, key };
}

export async function createSupabaseServerClient(): Promise<SupabaseClient> {
  const { url, key } = supabaseAuthConfig();
  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot write cookies. The proxy refreshes the
          // session on every request, so a skipped write here loses nothing.
        }
      },
    },
  });
}

/**
 * Whether Supabase refuses self-registration. Read from Supabase's public
 * settings endpoint. Invitations are only safe to bind while this is true:
 * otherwise anyone could pre-register an invited email with their own password
 * and keep that password after the real person confirms the address.
 */
export async function signupsAreDisabled(fetcher: typeof fetch = fetch): Promise<boolean> {
  const { url, key } = supabaseAuthConfig();
  const response = await fetcher(`${url}/auth/v1/settings`, { headers: { apikey: key }, cache: "no-store" });
  if (!response.ok) return false;
  const settings = (await response.json()) as { disable_signup?: unknown; external?: { anonymous_users?: unknown } };
  return settings.disable_signup === true && settings.external?.anonymous_users !== true;
}

/**
 * Returns the signed-in identity after verifying the session token's
 * signature, or null. Never trusts the cookie payload unverified.
 */
export async function verifiedSession(): Promise<{ authUserId: string; email: string | null } | null> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const email = typeof data.claims.email === "string" ? data.claims.email : null;
  return { authUserId: data.claims.sub, email };
}
