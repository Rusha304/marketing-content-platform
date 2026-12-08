import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/db/proxy";
import { env } from "@/lib/env-proxy";
import { contentSecurityPolicy, hardeningHeaders, newNonce } from "@/lib/security/headers";

/**
 * Every page gets a fresh nonce: Next stamps its own scripts with it, and the
 * policy refuses any other script. In development the policy only reports, so
 * hot reloading keeps working; production builds enforce it.
 */
export async function proxy(request: NextRequest) {
  const dev = process.env.NODE_ENV === "development";
  const nonce = newNonce();
  const https = request.nextUrl.protocol === "https:";
  const policy = contentSecurityPolicy({
    nonce,
    supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
    dev,
    https,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  });
  const header = dev ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";

  // Next reads the nonce from the request's CSP header and stamps its own scripts with it.
  const response = await updateSession(request, { "x-nonce": nonce, "Content-Security-Policy": policy });
  response.headers.set(header, policy);
  for (const [name, value] of hardeningHeaders({ https })) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
