import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkDatabase } from "@/lib/db/health";

vi.mock("@/lib/env", () => ({
  env: () => ({
    NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
  }),
}));

function respondWith(status: number, body: unknown) {
  vi.stubGlobal("fetch", async () => Response.json(body, { status }));
}

describe("checkDatabase", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is ready when the schema is in place", async () => {
    respondWith(200, true);
    expect(await checkDatabase()).toBe("ready");
    expect(console.error).not.toHaveBeenCalled();
  });

  it("reports missing migrations when the table is absent", async () => {
    respondWith(200, false);
    expect(await checkDatabase()).toBe("migrations_missing");
  });

  it("reports missing migrations when the function is absent", async () => {
    respondWith(404, { code: "PGRST202", message: "not found" });
    expect(await checkDatabase()).toBe("migrations_missing");
  });

  it("is unreachable, and says why in the log, on any other error", async () => {
    respondWith(401, { message: "Invalid API key" });
    expect(await checkDatabase()).toBe("unreachable");
    expect(vi.mocked(console.error).mock.calls.flat()).toContain(
      "Invalid API key",
    );
  });

  it("is unreachable, and logs the cause, when the connection fails", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:54321"), {
          code: "ECONNREFUSED",
        }),
      });
    });
    expect(await checkDatabase()).toBe("unreachable");
    expect(String(vi.mocked(console.error).mock.calls)).toContain(
      "ECONNREFUSED",
    );
  });

  it("gives up when the database does not answer in time", async () => {
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          );
        }),
    );
    expect(await checkDatabase(20)).toBe("unreachable");
  });
});
