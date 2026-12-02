import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/lib/db/types";
import { env } from "@/lib/env-proxy";

export const LAST_WORKSPACE_COOKIE = "last_workspace";

// /api/jobs checks its own bearer secret.
const PUBLIC_PATHS = ["/login", "/signup", "/auth", "/privacy", "/api/health", "/api/jobs", "/api/meta"];
const WORKSPACE_PATH = /^\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/|$)/i;

function isPublic(pathname: string) {
  return PUBLIC_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/**
 * Refreshes the session cookie on every request and sends signed-out visitors
 * to sign-in. This is a convenience, not the security boundary: every page and
 * action checks the user itself, and row-level security checks every query.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
          for (const [key, value] of Object.entries(headers)) {
            response.headers.set(key, value);
          }
        },
      },
    },
  );

  // Nothing may run between creating the client and this call.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  // Only page loads are redirected. A form posted after the session ended
  // reaches its action, whose own sign-in check sends a proper redirect;
  // redirecting the POST here would break the action and lose the input.
  const isRead = request.method === "GET" || request.method === "HEAD";
  if (!signedIn && isRead && !isPublic(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
    const redirect = NextResponse.redirect(url);
    // Keep any cookies the refresh just cleared, and the no-cache headers.
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    for (const name of ["cache-control", "expires", "pragma"]) {
      const value = response.headers.get(name);
      if (value) redirect.headers.set(name, value);
    }
    return redirect;
  }

  const workspace = WORKSPACE_PATH.exec(pathname)?.[1];
  if (signedIn && workspace) {
    // Membership is checked again whenever this cookie is used.
    response.cookies.set(LAST_WORKSPACE_COOKIE, workspace.toLowerCase(), {
      path: "/",
      sameSite: "lax",
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 365,
    });
  }

  return response;
}
