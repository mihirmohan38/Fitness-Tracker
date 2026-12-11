import { NextResponse, type NextRequest } from "next/server";

import { createSupabaseServerClient } from "@/lib/server/supabase-server";

export const runtime = "nodejs";

/** POST only, so a link or image on another site cannot sign someone out. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut({ scope: "local" });
  } catch (error) {
    console.error("Sign-out failed", error);
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url, { status: 303 });
}
