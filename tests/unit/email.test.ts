import { afterEach, describe, expect, it, vi } from "vitest";

const settings: { RESEND_API_KEY?: string; EMAIL_FROM: string } = {
  EMAIL_FROM: "Team <team@example.test>",
};
vi.mock("@/lib/env", () => ({ env: () => settings }));

const { sendEmail } = await import("@/lib/email/send");

const email = {
  to: "ana@example.test",
  subject: "Hi",
  text: "Body",
  idempotencyKey: "invite-1",
};

afterEach(() => {
  delete settings.RESEND_API_KEY;
  vi.restoreAllMocks();
});

describe("sendEmail", () => {
  it("does nothing and calls no network without a key", async () => {
    const fetcher = vi.fn<typeof fetch>();
    expect(await sendEmail(email, fetcher)).toBe("not_configured");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("posts the documented request to Resend", async () => {
    settings.RESEND_API_KEY = "re_test";
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ id: "x" }));
    expect(await sendEmail(email, fetcher)).toBe("sent");

    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe("https://api.resend.com/emails");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test");
    expect(headers.get("idempotency-key")).toBe("invite-1");
    expect(headers.get("user-agent")).toBeTruthy();
    expect(JSON.parse(String(init?.body))).toEqual({
      from: "Team <team@example.test>",
      to: ["ana@example.test"],
      subject: "Hi",
      text: "Body",
    });
  });

  it("reports a refusal without throwing or logging the key", async () => {
    settings.RESEND_API_KEY = "re_secret";
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>(async () =>
      Response.json({ name: "validation_error", statusCode: 403 }, { status: 403 }),
    );
    expect(await sendEmail(email, fetcher)).toBe("failed");
    expect(String(log.mock.calls)).toContain("validation_error");
    expect(String(log.mock.calls)).not.toContain("re_secret");
  });

  it("reports a network failure without throwing", async () => {
    settings.RESEND_API_KEY = "re_test";
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await sendEmail(email, fetcher)).toBe("failed");
  });
});
