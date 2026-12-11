"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";

import { callbackUrl, loginUrl, safeNextPath, siteOrigin } from "@/lib/server/auth-redirect";
import { isInvitedEmail } from "@/lib/server/profiles";
import { createSupabaseServerClient } from "@/lib/server/supabase-server";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

export async function sendMagicLink(formData: FormData): Promise<void> {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) redirect(loginUrl({ error: "invalid_email" }, next));

  // Only invited addresses are ever emailed, and every outcome looks the same
  // to the visitor (including Supabase's own rate limit), so the form cannot be
  // used to discover who has an account or to send mail to strangers.
  try {
    if (await isInvitedEmail(parsed.data)) {
      const origin = siteOrigin((await headers()).get("origin"));
      const supabase = await createSupabaseServerClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: parsed.data,
        // Identities are created by `pnpm profile:invite`, never by this form.
        options: { shouldCreateUser: false, emailRedirectTo: callbackUrl(origin, next) },
      });
      if (error) console.error("Magic link request failed", { code: error.code, status: error.status });
    }
  } catch (error) {
    console.error("Magic link request failed", error instanceof Error ? error.message : "unknown error");
  }
  redirect(loginUrl({ sent: "1" }, next));
}

export async function signInWithGoogle(formData: FormData): Promise<void> {
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const origin = siteOrigin((await headers()).get("origin"));
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: callbackUrl(origin, next) },
  });
  if (error || !data.url) {
    console.error("Google sign-in could not start", { code: error?.code, status: error?.status });
    redirect(loginUrl({ error: "google_failed" }, next));
  }
  redirect(data.url);
}
