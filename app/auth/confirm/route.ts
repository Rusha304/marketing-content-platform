import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { afterSignIn } from "@/lib/auth/destination";
import { takeNext } from "@/lib/auth/next-cookie";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";

const ALLOWED_TYPES: readonly EmailOtpType[] = ["email"];

function isAllowedType(value: string | null): value is EmailOtpType {
  return value !== null && (ALLOWED_TYPES as readonly string[]).includes(value);
}

/**
 * Every email link lands here. Our templates send a token hash, which works in
 * any browser. Supabase's default templates send a one-time code instead,
 * which only works in the browser that asked for the email; that happens if
 * the custom templates are missing or not loaded yet. Destinations come only
 * from our own cookie.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const code = params.get("code");
  const origin = env().APP_URL;
  const supabase = await createClient();

  let verified = false;
  if (tokenHash && isAllowedType(type)) {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    verified = !error;
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    verified = !error;
  }

  if (verified) {
    const destination = await afterSignIn(await takeNext());
    return NextResponse.redirect(new URL(destination, origin));
  }
  return NextResponse.redirect(new URL("/login?error=linkInvalid", origin));
}
