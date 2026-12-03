import "server-only";
import { authMockEnabled } from "@/lib/auth/mock";
import { env } from "@/lib/env";

export type SsoProvider = "google" | "azure";

/** The sign-in providers this deployment offers: the real ones it has settings for, and the local demo. */
export function availableProviders(): { real: SsoProvider[]; demo: boolean } {
  const e = env();
  const real: SsoProvider[] = [];
  if (e.GOOGLE_OAUTH_CLIENT_ID) real.push("google");
  if (e.AZURE_OAUTH_CLIENT_ID) real.push("azure");
  return { real, demo: authMockEnabled(e) };
}
