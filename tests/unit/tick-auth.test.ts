import { describe, expect, it } from "vitest";
import { backoffSeconds } from "@/lib/jobs/runner";
import { bearerMatches } from "@/lib/jobs/tick-auth";

describe("bearerMatches", () => {
  const secret = "a-long-random-secret-value";

  it("accepts the exact secret", () => {
    expect(bearerMatches(`Bearer ${secret}`, secret)).toBe(true);
  });

  it.each([
    ["no header", null],
    ["another scheme", `Basic ${secret}`],
    ["a different secret", "Bearer nope"],
    ["a longer secret", `Bearer ${secret}x`],
    ["an empty token", "Bearer "],
  ])("rejects %s", (_label, header) => {
    expect(bearerMatches(header, secret)).toBe(false);
  });

  it("fails closed when no secret is configured", () => {
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
    expect(bearerMatches("Bearer ", "")).toBe(false);
  });
});

describe("backoffSeconds", () => {
  it("waits 1, 5 and 15 minutes, then longer", () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffSeconds)).toEqual([60, 300, 900, 1800, 3600, 3600]);
  });
});
