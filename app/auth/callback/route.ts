import { NextResponse, type NextRequest } from "next/server";
import { afterSignIn } from "@/lib/auth/destination";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { kickJobRunner } from "@/lib/jobs/kick";
import { encrypt, hasEncryptionKey } from "@/lib/security/crypto";
import { safeNextPath } from "@/lib/validation";

/**
 * Google and Microsoft send people back here. The code becomes a session,
 * and the database records which provider (and domain, and tenant) it came
 * from, reading that from the session's own records. The provider's refresh
 * token is kept, encrypted, so the job runner can ask later whether the
 * person is still there.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const origin = env().APP_URL;
  const code = params.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=signInFailed", origin));

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.session) {
    console.error("OAuth sign-in failed:", error?.code);
    return NextResponse.redirect(new URL("/login?error=signInFailed", origin));
  }
  const token = data.session.provider_refresh_token;
  const registered = await supabase.rpc("register_session", { refresh_enc: token && hasEncryptionKey() ? encrypt(token) : "" });
  if (registered.error || !(registered.data as { ok?: boolean } | null)?.ok) {
    // The session still works, as a sign-in of unknown origin: a workspace requiring Google or Microsoft refuses it.
    console.error("Sign-in not recorded:", registered.error?.message ?? JSON.stringify(registered.data));
  } else {
    // Its first check with the provider is queued: run it now.
    kickJobRunner();
  }
  const destination = await afterSignIn(safeNextPath(params.get("next")));
  return NextResponse.redirect(new URL(destination, origin));
}
