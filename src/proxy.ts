/**
 * Keeps the Supabase session fresh and sends signed-out page requests to the
 * sign-in page. This is a convenience gate only: authorization is enforced by
 * requireUser() in every API handler, which verifies the session itself.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { MISCONFIGURED_MESSAGE, runtimeMode, sessionCookieOptions } from "@/lib/server/runtime-mode";

// `/.well-known/` serves OAuth discovery metadata, which MCP clients fetch without a session.
const PUBLIC_PREFIXES = ["/login", "/auth/", "/.well-known/"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix));
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const mode = runtimeMode();
  // Local SQLite mode has one implicit profile and no sign-in.
  if (mode === "local") return NextResponse.next();
  if (mode === "misconfigured") return new NextResponse(MISCONFIGURED_MESSAGE, { status: 503 });

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    // A hosted deployment without auth configuration must not serve anything.
    return new NextResponse("Sign-in is not configured.", { status: 503 });
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (cookiesToSet, headers) => {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // Carries Cache-Control: no-store so a response that sets session cookies is never cached.
        for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname } = request.nextUrl;

  if (signedIn || isPublicPath(pathname) || pathname.startsWith("/api/")) return response;

  const login = request.nextUrl.clone();
  login.pathname = "/login";
  login.search = "";
  if (pathname !== "/") login.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
  const redirect = NextResponse.redirect(login);
  for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
  const cacheControl = response.headers.get("cache-control");
  if (cacheControl) redirect.headers.set("cache-control", cacheControl);
  return redirect;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest)$).*)"],
};
