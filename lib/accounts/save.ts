import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import type { ConnectedAccount } from "@/lib/channels/connect";
import type { createClient } from "@/lib/db/server";
import { encrypt } from "@/lib/security/crypto";

type Client = Awaited<ReturnType<typeof createClient>>;

/** Encrypts the tokens and saves each account; returns how many were saved. Owners only (the database checks). */
export async function saveConnected(supabase: Client, workspace: string, provider: Channel, accounts: ConnectedAccount[]) {
  let saved = 0;
  for (const account of accounts) {
    const { error } = await supabase.rpc("connect_social_account", {
      ws: workspace,
      account_provider: provider,
      account_external_id: account.externalId,
      account_display_name: account.displayName,
      account_handle: account.handle as string,
      access_enc: encrypt(account.tokens.accessToken),
      refresh_enc: (account.tokens.refreshToken ? encrypt(account.tokens.refreshToken) : null) as string,
      access_expires: (account.tokens.expiresAt?.toISOString() ?? null) as string,
      refresh_expires: (account.tokens.refreshExpiresAt?.toISOString() ?? null) as string,
      account_scopes: account.scopes,
      account_meta: account.meta as never,
    });
    if (error) throw error;
    saved += 1;
  }
  return saved;
}

/** A stand-in account for mock mode: nothing leaves the machine. */
export function mockAccount(provider: Channel, name: string): ConnectedAccount {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || provider;
  return {
    externalId: `mock-${provider}-${slug}`,
    displayName: name,
    handle: provider === "bluesky" || provider === "instagram" ? `${slug}.example.test` : null,
    tokens: { accessToken: `mock-${crypto.randomUUID()}`, refreshToken: null, expiresAt: new Date(Date.now() + 60 * 86_400_000) },
    scopes: [],
    meta: { mock: true },
  };
}
