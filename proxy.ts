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
  const policy = contentSecurityPolicy({ nonce, supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL, dev, https });
  const header = dev ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", policy);

  const response = await updateSession(request, requestHeaders);
  response.headers.set(header, policy);
  for (const [name, value] of hardeningHeaders({ https })) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
