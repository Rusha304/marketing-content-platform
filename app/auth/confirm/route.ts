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

/** Every email link lands here. Destinations come only from our own cookie. */
export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type");
  const origin = env().APP_URL;

  if (tokenHash && isAllowedType(type)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) {
      const destination = await afterSignIn(await takeNext());
      return NextResponse.redirect(new URL(destination, origin));
    }
  }

  return NextResponse.redirect(new URL("/login?error=linkInvalid", origin));
}
