import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { cookieName, RETURN_COOKIE, sealState, STATE_TTL_SECONDS } from "@/lib/accounts/oauth-state";
import { mockAccount, saveConnected } from "@/lib/accounts/save";
import { getUser } from "@/lib/auth/session";
import { isOAuthChannel, OAUTH, oauthCredentials, redirectUri } from "@/lib/channels/oauth";
import { createClient } from "@/lib/db/server";
import { env } from "@/lib/env";
import { hasEncryptionKey } from "@/lib/security/crypto";

const NAMES = { linkedin: "LinkedIn", instagram: "Instagram", facebook: "Facebook Page" } as const;

/** Whether the request came from one of this app's own pages, not a link or a form on another site. */
function fromThisApp(request: NextRequest, appUrl: string): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  return request.headers.get("origin") === new URL(appUrl).origin;
}

/**
 * Connecting starts from the accounts page's button, a POST: a link cannot
 * connect an account, so a GET only goes back to that page.
 */
export async function GET(request: NextRequest) {
  const workspace = request.nextUrl.searchParams.get("workspace") ?? "";
  const target = z.uuid().safeParse(workspace).success ? `/${workspace}/settings/accounts` : "/";
  return NextResponse.redirect(new URL(target, env().APP_URL));
}

/** Starts connecting a LinkedIn, Instagram or Facebook account for a workspace (owners only). */
export async function POST(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const form = await request.formData().catch(() => null);
  const workspace = String(form?.get("workspace") ?? "");
  const appUrl = env().APP_URL;
  // 303: the browser follows with a GET, never re-sending the form.
  const go = (target: string | URL) => NextResponse.redirect(typeof target === "string" ? new URL(target, appUrl) : target, 303);
  if (!isOAuthChannel(provider) || !z.uuid().safeParse(workspace).success) return go("/");
  const back = (query: string) => go(`/${workspace}/settings/accounts?${query}`);
  if (!fromThisApp(request, appUrl)) return back("error=notAllowed");
  const user = await getUser();
  if (!user) return go(`/login?next=${encodeURIComponent(`/${workspace}/settings/accounts`)}`);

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
  // "Turn on analytics" asks for the insights permissions too; connecting alone does not, so it works before they are added to the app.
  const analytics = form?.get("analytics") === "1";
  const response = go(OAUTH[provider].authorizeUrl({ clientId: credentials.clientId, redirectUri: redirectUri(provider), state, analytics }));
  const cookie = { httpOnly: true, secure: appUrl.startsWith("https://"), sameSite: "lax" as const, path: `/api/oauth/${provider}` };
  response.cookies.set(cookieName(provider), sealState({ state, workspace, user: user.id }), { ...cookie, maxAge: STATE_TTL_SECONDS });
  // Outlives the state, so a round trip that took too long still comes back to the right page.
  response.cookies.set(RETURN_COOKIE, workspace, { ...cookie, maxAge: 86_400 });
  return response;
}
