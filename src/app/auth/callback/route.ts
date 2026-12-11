/**
 * Completes a magic-link or Google sign-in. This is the one place a verified
 * identity is bound to its invitation; an identity with no invitation is signed
 * out again and never reaches the app.
 */
import { NextResponse, type NextRequest } from "next/server";

import { callbackDestination, loginUrl, safeNextPath } from "@/lib/server/auth-redirect";
import { linkInvitedProfile } from "@/lib/server/profiles";
import { createSupabaseServerClient, signupsAreDisabled } from "@/lib/server/supabase-server";

export const runtime = "nodejs";

/** Back to sign-in with the error, keeping `next` so a second attempt returns to the same place. */
function loginRedirect(request: NextRequest, error: string): NextResponse {
  return NextResponse.redirect(new URL(loginUrl({ error }, safeNextPath(request.nextUrl.searchParams.get("next"))), request.nextUrl.origin));
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return loginRedirect(request, "link_invalid");

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    const user = data?.user;
    if (error || !user?.email || !user.email_confirmed_at) return loginRedirect(request, "link_invalid");

    // Fail closed on a Supabase project that still allows self-registration.
    if (!(await signupsAreDisabled())) {
      console.error("Sign-in refused: Supabase self-registration is enabled. Turn off new sign-ups in Supabase Auth.");
      await supabase.auth.signOut({ scope: "local" });
      return loginRedirect(request, "misconfigured");
    }

    const profile = await linkInvitedProfile({ authUserId: user.id, email: user.email });
    if (!profile) {
      await supabase.auth.signOut({ scope: "local" });
      return loginRedirect(request, "not_invited");
    }

    return NextResponse.redirect(callbackDestination(new URL(request.nextUrl.toString()), request.nextUrl.searchParams.get("next")));
  } catch (error) {
    console.error("Sign-in callback failed", error);
    return loginRedirect(request, "link_invalid");
  }
}
