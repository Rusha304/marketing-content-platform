import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canRetry } from "@/lib/library/retry";
import { sniffImage } from "@/lib/library/upload-client";

describe("retrying a source", () => {
  const file = { kind: "file" as const, errorParams: {} };
  it.each([
    ["waiting for AI", { ...file, status: "needs_model", errorCode: "waitingForModel" }, true],
    ["a generic failure", { ...file, status: "failed", errorCode: "failed" }, true],
    ["a failure from before codes existed", { ...file, status: "failed", errorCode: null }, true],
    ["a refused file type", { ...file, status: "failed", errorCode: "unsupportedType" }, false],
    ["a duplicate", { ...file, status: "failed", errorCode: "duplicate" }, false],
    ["the quota", { ...file, status: "failed", errorCode: "quota" }, false],
    ["a page that did not load", { kind: "url" as const, status: "failed", errorCode: "urlRefused", errorParams: { reason: "http_status" } }, true],
    ["an address that is not public", { kind: "url" as const, status: "failed", errorCode: "urlRefused", errorParams: { reason: "blocked" } }, false],
    ["a ready source", { ...file, status: "ready", errorCode: null }, false],
  ])("is offered for %s: %s", (_label, source, expected) => {
    expect(canRetry(source)).toBe(expected);
  });
});

describe("telling an image by its first bytes", () => {
  it.each([
    ["photo.png", "image/png"],
    ["photo.jpg", "image/jpeg"],
    ["photo.webp", "image/webp"],
    ["brochure.pdf", null],
    ["notes.docx", null],
  ])("reads %s as %s", async (name, expected) => {
    expect(await sniffImage(new Blob([readFileSync(`tests/fixtures/${name}`)]))).toBe(expected);
  });
});
