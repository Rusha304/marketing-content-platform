/**
 * Asks Google or Microsoft whether a person's sign-in still stands, the way
 * a university cuts off a departed student: by refreshing the provider's
 * refresh token kept from their sign-in. A refusal ("invalid_grant") means
 * the account was disabled, deleted, or its sessions revoked there. Anything
 * else (a network error, a misconfigured app, a prompt for MFA) proves
 * nothing, so it is "unknown" and the session is left alone until the next
 * check.
 */

export type IdpProvider = "google" | "azure";

export type IdpCheck =
  | { status: "active"; refreshToken?: string }
  | { status: "revoked"; reason: string }
  | { status: "unknown"; reason: string };

export interface IdpConfig {
  clientId: string;
  clientSecret: string;
  /** Microsoft only: the tenant the session signed in through, or "organizations". */
  tenant?: string | null;
}

type Fetch = (input: string, init: RequestInit) => Promise<Pick<Response, "status" | "json">>;

const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const azureToken = (tenant: string) => `https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`;
const TENANT = /^(organizations|common|consumers|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * Microsoft answers invalid_grant for more than a cut-off: a prompt for MFA or
 * a Conditional Access step comes back the same way. Only these codes mean the
 * person is gone: account disabled (50057), not found (50034), grant revoked
 * or password changed (50173, 50132), expired or revoked (70008), unused too
 * long (700082).
 */
const MICROSOFT_CUT_OFF = new Set([50057, 50034, 50173, 50132, 70008, 700082]);

export async function checkRefreshToken(provider: IdpProvider, refreshToken: string, config: IdpConfig, fetchImpl: Fetch = fetch): Promise<IdpCheck> {
  const tenant = config.tenant && TENANT.test(config.tenant) ? config.tenant : "organizations";
  const url = provider === "google" ? GOOGLE_TOKEN : azureToken(tenant);
  const form = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    ...(provider === "azure" ? { scope: "openid offline_access" } : {}),
  });

  let response: Pick<Response, "status" | "json">;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
      redirect: "error",
    });
  } catch (error) {
    return { status: "unknown", reason: `network: ${error instanceof Error ? error.name : "error"}` };
  }

  const body = (await response.json().catch(() => null)) as {
    error?: unknown;
    error_description?: unknown;
    error_codes?: unknown;
    suberror?: unknown;
    refresh_token?: unknown;
  } | null;
  if (response.status === 200) {
    // Microsoft hands back a new refresh token each time; the old one keeps working a while, but keep the newest.
    return typeof body?.refresh_token === "string" && body.refresh_token ? { status: "active", refreshToken: body.refresh_token } : { status: "active" };
  }
  const error = typeof body?.error === "string" ? body.error : "";
  if (response.status === 400 && error === "invalid_grant") {
    const codes = Array.isArray(body?.error_codes) ? body.error_codes.filter((code): code is number => typeof code === "number") : [];
    const reason = codes.length ? `invalid_grant (AADSTS${codes.join(", AADSTS")})` : "invalid_grant";
    // Google's invalid_grant always means the grant is gone; Microsoft's only for the codes above.
    if (provider === "google") return { status: "revoked", reason };
    const cutOff = codes.some((code) => MICROSOFT_CUT_OFF.has(code)) && typeof body?.suberror !== "string";
    return cutOff ? { status: "revoked", reason } : { status: "unknown", reason };
  }
  return { status: "unknown", reason: `${response.status}${error ? ` ${error}` : ""}` };
}
