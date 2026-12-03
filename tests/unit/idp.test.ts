import { describe, expect, it } from "vitest";
import { checkRefreshToken } from "@/lib/auth/idp";

// The identity-provider check refreshes the provider's token: only a refused
// grant means the person was cut off there; anything else proves nothing.

function fake(status: number, body: unknown) {
  const calls: { url: string; body: string }[] = [];
  const fetchImpl = async (url: string, init: RequestInit) => {
    calls.push({ url, body: String(init.body) });
    return { status, json: async () => body };
  };
  return { calls, fetchImpl };
}

const config = { clientId: "client", clientSecret: "secret" };

describe("checkRefreshToken", () => {
  it("asks Google with the refresh token, and a working grant means the person is still there", async () => {
    const { calls, fetchImpl } = fake(200, { access_token: "x", expires_in: 3599 });
    expect(await checkRefreshToken("google", "1//refresh", config, fetchImpl)).toEqual({ status: "active" });
    expect(calls[0]!.url).toBe("https://oauth2.googleapis.com/token");
    expect(new URLSearchParams(calls[0]!.body).get("grant_type")).toBe("refresh_token");
    expect(new URLSearchParams(calls[0]!.body).get("refresh_token")).toBe("1//refresh");
  });

  it("treats invalid_grant as cut off at the provider", async () => {
    const google = fake(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    expect(await checkRefreshToken("google", "t", config, google.fetchImpl)).toEqual({ status: "revoked", reason: "invalid_grant" });
    const microsoft = fake(400, { error: "invalid_grant", error_codes: [50057], error_description: "AADSTS50057: The user account is disabled." });
    expect(await checkRefreshToken("azure", "t", { ...config, tenant: "11111111-2222-3333-4444-555555555555" }, microsoft.fetchImpl)).toEqual({
      status: "revoked",
      reason: "invalid_grant (AADSTS50057)",
    });
    expect(microsoft.calls[0]!.url).toBe("https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/oauth2/v2.0/token");
    expect(new URLSearchParams(microsoft.calls[0]!.body).get("scope")).toBe("openid offline_access");
  });

  it("does not take a Microsoft prompt for MFA or Conditional Access, which also comes back as invalid_grant, as a cut-off", async () => {
    for (const body of [
      { error: "invalid_grant", error_codes: [50076], suberror: "basic_action" },
      { error: "invalid_grant", error_codes: [53003] },
      { error: "invalid_grant", error_codes: [65001], suberror: "consent_required" },
      { error: "invalid_grant", error_codes: [50173], suberror: "message_only" },
      { error: "invalid_grant" },
    ]) {
      expect((await checkRefreshToken("azure", "t", config, fake(400, body).fetchImpl)).status, JSON.stringify(body)).toBe("unknown");
    }
    for (const code of [50057, 50034, 50173, 70008, 700082]) {
      expect((await checkRefreshToken("azure", "t", config, fake(400, { error: "invalid_grant", error_codes: [code] }).fetchImpl)).status, String(code)).toBe("revoked");
    }
  });

  it("keeps Microsoft's new refresh token", async () => {
    const { fetchImpl } = fake(200, { access_token: "x", refresh_token: "next" });
    expect(await checkRefreshToken("azure", "t", config, fetchImpl)).toEqual({ status: "active", refreshToken: "next" });
  });

  it("proves nothing from a misconfigured app, a prompt for MFA, an outage or a network failure", async () => {
    expect(await checkRefreshToken("google", "t", config, fake(401, { error: "invalid_client" }).fetchImpl)).toEqual({ status: "unknown", reason: "401 invalid_client" });
    expect(await checkRefreshToken("azure", "t", config, fake(400, { error: "interaction_required" }).fetchImpl)).toEqual({ status: "unknown", reason: "400 interaction_required" });
    expect(await checkRefreshToken("google", "t", config, fake(503, null).fetchImpl)).toEqual({ status: "unknown", reason: "503" });
    const failing = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await checkRefreshToken("google", "t", config, failing)).toEqual({ status: "unknown", reason: "network: TypeError" });
  });

  it("never puts an untrusted tenant into the address", async () => {
    const { calls, fetchImpl } = fake(200, {});
    await checkRefreshToken("azure", "t", { ...config, tenant: "evil.example/../x" }, fetchImpl);
    expect(calls[0]!.url).toBe("https://login.microsoftonline.com/organizations/oauth2/v2.0/token");
  });
});
