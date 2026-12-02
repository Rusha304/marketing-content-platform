"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authFailure, type AuthFailure } from "@/lib/auth/errors";
import { afterSignIn } from "@/lib/auth/destination";
import { rememberNext } from "@/lib/auth/next-cookie";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { credentialsSchema, emailSchema, safeNextPath } from "@/lib/validation";

export interface AuthFormState {
  error?: AuthFailure | "unexpected";
  sent?: "magicLink" | "confirm";
  email?: string;
}

function submittedEmail(formData: FormData) {
  const value = formData.get("email");
  return typeof value === "string" ? value : "";
}

function readNext(formData: FormData) {
  return safeNextPath(formData.get("next"));
}

export async function signIn(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = z
    .object({ email: emailSchema, password: z.string().min(1) })
    .safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: "invalidCredentials", email: submittedEmail(formData) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: authFailure(error), email: parsed.data.email };

  redirect(await afterSignIn(readNext(formData)));
}

export async function signUp(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = credentialsSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return {
      error: field === "password" ? "weakPassword" : "invalidEmail",
      email: submittedEmail(formData),
    };
  }

  const next = readNext(formData);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${env().APP_URL}/auth/confirm` },
  });
  if (error) return { error: authFailure(error), email: parsed.data.email };

  // With email confirmation on, there is no session until the link is opened.
  if (!data.session) {
    await rememberNext(next);
    return { sent: "confirm", email: parsed.data.email };
  }
  redirect(await afterSignIn(next));
}

export async function sendMagicLink(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) return { error: "invalidEmail", email: submittedEmail(formData) };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${env().APP_URL}/auth/confirm`,
    },
  });

  // Every outcome gets the same reply, so this form cannot tell anyone which
  // addresses have an account. Errors only reach existing accounts (unknown
  // ones stop at otp_disabled), so even a rate limit would give that away.
  if (error && error.code !== "otp_disabled") {
    console.error("Magic link failed:", error.code, error.message);
  }

  await rememberNext(readNext(formData));
  return { sent: "magicLink", email: parsed.data };
}

export async function signOut(formData?: FormData) {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  const next = safeNextPath(formData?.get("next"));
  redirect(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
}
