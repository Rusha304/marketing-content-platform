import { describe, expect, it } from "vitest";
import { limits, maxUploadBytes } from "@/lib/config";

describe("limits", () => {
  it("caps each upload kind", () => {
    expect(maxUploadBytes("document")).toBe(20 * 1024 * 1024);
    expect(maxUploadBytes("image")).toBe(10 * 1024 * 1024);
    expect(maxUploadBytes("video")).toBe(50 * 1024 * 1024);
  });

  it("keeps the default workspace quota inside the free storage tier", () => {
    expect(limits.workspaceStorageBytes).toBe(300 * 1024 * 1024);
  });
});
