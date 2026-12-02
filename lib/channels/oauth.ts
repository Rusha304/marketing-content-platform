import "server-only";
import { facebookOAuth } from "@/lib/channels/adapters/facebook";
import { instagramOAuth } from "@/lib/channels/adapters/instagram";
import { linkedinOAuth } from "@/lib/channels/adapters/linkedin";
import type { OAuthProvider } from "@/lib/channels/connect";
import { env } from "@/lib/env";

export const OAUTH_PROVIDERS = ["linkedin", "instagram", "facebook"] as const;
export type OAuthChannel = (typeof OAUTH_PROVIDERS)[number];

export const OAUTH: Record<OAuthChannel, OAuthProvider> = {
  linkedin: linkedinOAuth,
  instagram: instagramOAuth,
  facebook: facebookOAuth,
};

export function isOAuthChannel(value: string): value is OAuthChannel {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

/** The app's id and secret for a provider, or null when they are not set. */
export function oauthCredentials(provider: OAuthChannel): { clientId: string; clientSecret: string } | null {
  const names = OAUTH[provider].credentials;
  const settings = env();
  const clientId = settings[names.id];
  const clientSecret = settings[names.secret];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Where the provider sends the person back: registered as-is in each developer portal. */
export function redirectUri(provider: OAuthChannel): string {
  return `${env().APP_URL}/api/oauth/${provider}/callback`;
}
