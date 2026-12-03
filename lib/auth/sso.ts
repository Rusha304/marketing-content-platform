"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { afterSignIn } from "@/lib/auth/destination";
import { authMockEnabled, demoPassword } from "@/lib/auth/mock";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { safeNextPath } from "@/lib/validation";

/**
 * Sign-in with Google and Microsoft (through Supabase Auth), and the local
 * demo provider that stands in for both in mock mode.
 */

const providerSchema = z.enum(["google", "azure"]);

/** Starts a Google or Microsoft sign-in; the provider sends the person back to /auth/callback. */
export async function signInWithProvider(formData: FormData) {
  const provider = providerSchema.safeParse(formData.get("provider"));
  const next = safeNextPath(formData.get("next"));
  const e = env();
  if (!provider.success || !(provider.data === "google" ? e.GOOGLE_OAUTH_CLIENT_ID : e.AZURE_OAUTH_CLIENT_ID)) {
    redirect("/login?error=unexpected");
  }
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: provider.data,
    options: {
      redirectTo: `${e.APP_URL}/auth/callback?next=${encodeURIComponent(next)}`,
      skipBrowserRedirect: true,
      // A refresh token is what lets the app ask later whether the person is still there.
      ...(provider.data === "google"
        ? { queryParams: { access_type: "offline", prompt: "consent" } }
        : { scopes: "email offline_access" }),
    },
  });
  if (error || !data.url) {
    console.error("Could not start the sign-in:", error?.code, error?.message);
    redirect("/login?error=unexpected");
  }
  redirect(data.url);
}

const demoInput = z.object({ email: z.email().max(320), provider: providerSchema, next: z.string().optional() });

/**
 * The demo provider's "Continue as": signs in as a demo identity with the
 * password only the demo provider can derive, then records the sign-in as
 * that provider's. Refused for an identity turned off at the provider, as
 * Google or Microsoft would refuse it.
 */
export async function demoSignIn(formData: FormData) {
  const e = env();
  if (!authMockEnabled(e)) redirect("/login");
  const parsed = demoInput.safeParse({ email: formData.get("email"), provider: formData.get("provider"), next: formData.get("next") ?? undefined });
  if (!parsed.success) redirect("/login?error=unexpected");
  const { email, provider } = parsed.data;
  const next = safeNextPath(parsed.data.next);
  const supabase = await createClient();
  const listed = await supabase.rpc("demo_identity_list");
  const identity = (listed.data ?? []).find((row) => row.email === email.toLowerCase() && row.provider === provider);
  if (!identity) redirect(`/auth/demo?provider=${provider}&next=${encodeURIComponent(next)}&error=unknown`);
  if (identity.disabled) redirect(`/auth/demo?provider=${provider}&next=${encodeURIComponent(next)}&error=disabled`);

  const { error } = await supabase.auth.signInWithPassword({ email, password: demoPassword(e.AUTH_MOCK_SECRET!, email) });
  if (error) {
    console.error("Demo sign-in failed:", error.code);
    redirect(`/auth/demo?provider=${provider}&next=${encodeURIComponent(next)}&error=unknown`);
  }
  const registered = await supabase.rpc("register_demo_session");
  if (registered.error || !(registered.data as { ok?: boolean } | null)?.ok) {
    console.error("Demo sign-in not recorded:", registered.error?.message ?? JSON.stringify(registered.data));
  }
  redirect(await afterSignIn(next));
}

/** The demo provider's admin console: turns an account off or on, as a university's IT would. */
export async function setDemoIdentityDisabled(formData: FormData) {
  if (!authMockEnabled(env())) redirect("/login");
  const parsed = z
    .object({ email: z.email().max(320), off: z.enum(["true", "false"]), provider: providerSchema, next: z.string().optional() })
    .safeParse({ email: formData.get("email"), off: formData.get("off"), provider: formData.get("provider"), next: formData.get("next") ?? undefined });
  if (!parsed.success) redirect("/auth/demo");
  const supabase = await createClient();
  await supabase.rpc("set_demo_identity_disabled", { identity_email: parsed.data.email, off: parsed.data.off === "true" });
  redirect(`/auth/demo?provider=${parsed.data.provider}&next=${encodeURIComponent(safeNextPath(parsed.data.next))}&admin=1`);
}
