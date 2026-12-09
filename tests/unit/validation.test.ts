import { describe, expect, it } from "vitest";
import { databaseFailure } from "@/lib/db/errors";
import {
  credentialsSchema,
  inviteSchema,
  safeNextPath,
  workspaceSettingsSchema,
} from "@/lib/validation";

describe("safeNextPath", () => {
  it.each([
    ["/w/123/dashboard?tab=1#x", "/w/123/dashboard?tab=1#x"],
    ["/invite/abc", "/invite/abc"],
  ])("keeps the same-origin path %s", (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    "https://evil.test/",
    "//evil.test/path",
    "/\\evil.test",
    "javascript:alert(1)",
    "/.//evil.com",
    "/%2e//evil.com",
    "/a/..//evil.com",
    "/./\t/evil.com",
    "dashboard",
    "",
    undefined,
    42,
  ])("falls back for %s", (input) => {
    expect(safeNextPath(input, "/home")).toBe("/home");
  });
});

describe("form schemas", () => {
  it("normalises email addresses", () => {
    expect(
      credentialsSchema.parse({ email: "  Ana@Example.TEST ", password: "12345678" })
        .email,
    ).toBe("ana@example.test");
  });

  it("rejects short passwords and bad emails", () => {
    expect(
      credentialsSchema.safeParse({ email: "a@b.test", password: "1234567" }).success,
    ).toBe(false);
    expect(inviteSchema.safeParse({ email: "nope", role: "editor" }).success).toBe(
      false,
    );
  });

  it("only accepts known roles", () => {
    expect(inviteSchema.safeParse({ email: "a@b.test", role: "admin" }).success).toBe(
      false,
    );
  });

  it("validates workspace settings", () => {
    const valid = { name: " Studio ", timezone: "Asia/Seoul", default_language: "ko" };
    expect(workspaceSettingsSchema.parse(valid).name).toBe("Studio");
    expect(
      workspaceSettingsSchema.safeParse({ ...valid, timezone: "Mars/Base" }).success,
    ).toBe(false);
    expect(workspaceSettingsSchema.safeParse({ ...valid, name: "  " }).success).toBe(
      false,
    );
    expect(
      workspaceSettingsSchema.safeParse({ ...valid, default_language: "fr" }).success,
    ).toBe(false);
    expect(workspaceSettingsSchema.parse({ ...valid, review_written_posts: false }).review_written_posts).toBe(false);
    expect(workspaceSettingsSchema.safeParse({ ...valid, review_written_posts: "yes" }).success).toBe(false);
  });
});

describe("databaseFailure", () => {
  it.each([
    [{ message: "last_owner", code: "P0001" }, "lastOwner"],
    [{ message: "already_member", code: "23505" }, "alreadyMember"],
    [{ message: "invalid_invitation", code: "P0002" }, "invalidInvitation"],
    [{ message: "not_allowed", code: "42501" }, "notAllowed"],
    [{ message: "permission denied for function x", code: "42501" }, "notAllowed"],
    [
      { message: 'violates check constraint "workspaces_name_not_blank"', code: "23514" },
      "invalid",
    ],
    [
      { message: 'violates check constraint "workspaces_timezone_check"', code: "23514" },
      "unexpected",
    ],
    [{ message: "boom", code: "XX000" }, "unexpected"],
  ])("maps %o", (error, expected) => {
    expect(databaseFailure(error)).toBe(expected);
  });
});
