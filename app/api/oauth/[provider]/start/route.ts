import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { cookieName, sealState, STATE_TTL_SECONDS } from "@/lib/accounts/oauth-state";
import { mockAccount, saveConnected } from "@/lib/accounts/save";
import { getUser } from "@/lib/auth/session";
import { isOAuthChannel, OAUTH, oauthCredentials, redirectUri } from "@/lib/channels/oauth";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { hasEncryptionKey } from "@/lib/security/crypto";

const NAMES = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook Page" } as const;

/** Starts connecting a LinkedIn, Instagram or Facebook account for a workspace (owners only). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const workspace = request.nextUrl.searchParams.get("workspace") ?? "";
  const appUrl = env().APP_URL;
  if (!isOAuthChannel(provider) || !z.uuid().safeParse(workspace).success) {
    return NextResponse.redirect(new URL("/", appUrl));
  }
  const back = (query: string) => NextResponse.redirect(new URL(`/${workspace}/settings/accounts?${query}`, appUrl));
  const user = await getUser();
  if (!user) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent(`/${workspace}/settings/accounts`)}`, appUrl));

  const supabase = await createClient();
  const member = await supabase.from("workspace_members").select("role").eq("workspace_id", workspace).eq("user_id", user.id).maybeSingle();
  if (member.data?.role !== "owner") return back("error=notAllowed");
  if (!hasEncryptionKey()) return back("error=notConfigured");

  // Mock mode: a stand-in account, no provider involved.
  if (env().CHANNELS_MOCK) {
    await saveConnected(supabase, workspace, provider, [mockAccount(provider, `${NAMES[provider]} test account`)]);
    return back(`connected=${provider}`);
  }
  const credentials = oauthCredentials(provider);
  if (!credentials) return back("error=notConfigured");

  const state = randomBytes(32).toString("base64url");
  const response = NextResponse.redirect(
    OAUTH[provider].authorizeUrl({ clientId: credentials.clientId, redirectUri: redirectUri(provider), state }),
  );
  response.cookies.set(cookieName(provider), sealState({ state, workspace, user: user.id }), {
    httpOnly: true,
    secure: appUrl.startsWith("https://"),
    sameSite: "lax",
    path: `/api/oauth/${provider}`,
    maxAge: STATE_TTL_SECONDS,
  });
  return response;
}
