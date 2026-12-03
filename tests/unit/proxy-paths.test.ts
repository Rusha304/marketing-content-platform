import { describe, expect, it } from "vitest";
import { isPublic } from "@/lib/auth/public-paths";

describe("public paths", () => {
  it("the landing page is public, and only it", () => {
    expect(isPublic("/")).toBe(true);
    expect(isPublic("/campaigns")).toBe(false);
    expect(isPublic("/workspaces/new")).toBe(false);
    expect(isPublic("/3f1c2a7e-1b2c-4d5e-8f90-123456789abc/dashboard")).toBe(false);
  });

  it("sign-in pages and their sub-paths are public, look-alike prefixes are not", () => {
    expect(isPublic("/login")).toBe(true);
    expect(isPublic("/auth/confirm")).toBe(true);
    expect(isPublic("/loginx")).toBe(false);
    expect(isPublic("/privacy")).toBe(true);
  });
});
