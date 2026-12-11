"use server";

import { notFound, redirect } from "next/navigation";

import { loginUrl } from "@/lib/server/auth-redirect";
import { isHostedRuntime, requireUser, UnauthenticatedError } from "@/lib/server/current-user";
import { decideConsent, parseAuthorizationId, type ConsentDecision } from "@/lib/server/oauth-consent";
import { createSupabaseServerClient } from "@/lib/server/supabase-server";

const consentPath = (authorizationId: string) => `/oauth/consent?authorization_id=${authorizationId}`;

/**
 * Records the decision with Supabase for the signed-in, invited person and
 * sends the browser to the URL Supabase returns: the app's callback with a
 * code, or with access_denied.
 */
async function decide(formData: FormData, decision: ConsentDecision): Promise<void> {
  if (!isHostedRuntime()) notFound();
  const authorizationId = parseAuthorizationId(formData.get("authorization_id"));
  if (!authorizationId) redirect("/oauth/consent");

  let destination = `${consentPath(authorizationId)}&error=decision_failed`;
  try {
    await requireUser();
    const supabase = await createSupabaseServerClient();
    const url = await decideConsent(authorizationId, decision, supabase.auth.oauth);
    if (url) destination = url;
  } catch (error) {
    if (error instanceof UnauthenticatedError) {
      destination = loginUrl({}, consentPath(authorizationId));
    } else {
      // NotInvitedError lands back on the page, which explains it.
      console.error("OAuth consent decision failed", error instanceof Error ? error.name : "unknown error");
    }
  }
  redirect(destination);
}

export async function approveAuthorization(formData: FormData): Promise<void> {
  await decide(formData, "approve");
}

export async function denyAuthorization(formData: FormData): Promise<void> {
  await decide(formData, "deny");
}
