import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, hardeningHeaders, newNonce } from "@/lib/security/headers";

const policy = (dev: boolean, https = true) => contentSecurityPolicy({ nonce: "abc123", supabaseUrl: "https://proj.supabase.co/", dev, https });
const directive = (text: string, name: string) => text.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";

describe("content security policy", () => {
  it("allows only nonce-stamped scripts in production, with no eval or inline scripts", () => {
    const scripts = directive(policy(false), "script-src");
    expect(scripts).toContain("'nonce-abc123'");
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(scripts).not.toContain("'unsafe-inline'");
  });

  it("allows eval only in development, for hot reloading", () => {
    expect(directive(policy(true), "script-src")).toContain("'unsafe-eval'");
  });

  it("cannot be framed, embeds no plugins and keeps the base URL", () => {
    expect(directive(policy(false), "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(policy(false), "object-src")).toBe("object-src 'none'");
    expect(directive(policy(false), "base-uri")).toBe("base-uri 'self'");
  });

  it("frames nothing but a signed link to an uploaded file, for a library PDF's own page", () => {
    expect(directive(policy(false), "frame-src")).toBe("frame-src https://proj.supabase.co/storage/v1/object/sign/sources/");
  });

  it("talks only to itself and Supabase, and lets sign-in forms go to the providers", () => {
    expect(directive(policy(false), "connect-src")).toBe("connect-src 'self' https://proj.supabase.co wss://proj.supabase.co");
    const forms = directive(policy(false), "form-action");
    for (const origin of ["https://accounts.google.com", "https://login.microsoftonline.com", "https://www.facebook.com", "https://www.linkedin.com"]) {
      expect(forms).toContain(origin);
    }
    expect(policy(false)).toContain("upgrade-insecure-requests");
    // A site served over plain http (a local build) would break if it upgraded its own requests.
    expect(policy(false, false)).not.toContain("upgrade-insecure-requests");
  });

  it("makes a different nonce every time", () => {
    expect(newNonce()).not.toBe(newNonce());
    expect(newNonce()).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("adds HSTS only over https", () => {
    expect(hardeningHeaders({ https: true }).map(([name]) => name)).toContain("Strict-Transport-Security");
    expect(hardeningHeaders({ https: false }).map(([name]) => name)).not.toContain("Strict-Transport-Security");
  });
});
