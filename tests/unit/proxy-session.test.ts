import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

// A session refresh rewrites the auth cookie part-way through the proxy. The
// page must render with the new cookie and with the nonce headers, not with a
// copy of the request taken before the refresh.
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: { cookies: { setAll: (cookies: { name: string; value: string; options: object }[], headers: Record<string, string>) => void } }) => ({
    auth: {
      getClaims: async () => {
        options.cookies.setAll([{ name: "sb-auth-token", value: "refreshed", options: { path: "/" } }], {});
        return { data: { claims: { sub: "user-1" } } };
      },
    },
  }),
}));

let updateSession: typeof import("@/lib/db/proxy").updateSession;
beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL ??= "http://127.0.0.1:54321";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??= "test-key";
  ({ updateSession } = await import("@/lib/db/proxy"));
});

describe("the session proxy", () => {
  it("hands the page the refreshed cookie together with the nonce headers", async () => {
    const request = new NextRequest("http://localhost:3000/3f1c2a7e-1b2c-4d5e-8f90-123456789abc/dashboard", {
      headers: { cookie: "sb-auth-token=stale" },
    });
    const response = await updateSession(request, { "x-nonce": "n0nce", "Content-Security-Policy": "script-src 'nonce-n0nce'" });
    expect(response.headers.get("x-middleware-request-cookie")).toContain("sb-auth-token=refreshed");
    expect(response.headers.get("x-middleware-request-x-nonce")).toBe("n0nce");
    expect(response.headers.get("x-middleware-request-content-security-policy")).toContain("n0nce");
    // And the browser gets the new cookie too.
    expect(response.cookies.get("sb-auth-token")?.value).toBe("refreshed");
  });
});
