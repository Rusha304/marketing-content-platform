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
  if (!parsed.success) return { error: "invalidCredentials" };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: authFailure(error) };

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
    return { error: field === "password" ? "weakPassword" : "invalidEmail" };
  }

  const next = readNext(formData);
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    ...parsed.data,
    options: { emailRedirectTo: `${env().APP_URL}/auth/confirm` },
  });
  if (error) return { error: authFailure(error) };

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
  if (!parsed.success) return { error: "invalidEmail" };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${env().APP_URL}/auth/confirm`,
    },
  });

  // An unknown address gets the same answer as a known one, so the form
  // cannot be used to find out who has an account.
  if (error && error.code !== "otp_disabled") {
    const failure = authFailure(error);
    if (failure === "unexpected") {
      console.error("Magic link failed:", error.code, error.message);
    }
    return { error: failure };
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
