import "server-only";
import { env } from "@/lib/env";

export interface Email {
  to: string;
  subject: string;
  text: string;
  /** Resend keeps this for 24 hours, so a retry never sends twice. */
  idempotencyKey: string;
}

export type SendResult = "sent" | "not_configured" | "failed";

/**
 * Sends through Resend when a key is set. Without one it does nothing, so the
 * caller must always have another way to deliver the content.
 */
export async function sendEmail(email: Email, fetcher: typeof fetch = fetch): Promise<SendResult> {
  const { RESEND_API_KEY, EMAIL_FROM } = env();
  if (!RESEND_API_KEY) return "not_configured";

  try {
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "User-Agent": "marketing-content-platform/1.0",
        "Idempotency-Key": email.idempotencyKey,
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [email.to],
        subject: email.subject,
        text: email.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.ok) return "sent";

    const body = (await response.json().catch(() => ({}))) as { name?: string };
    console.error("Email was not sent:", response.status, body.name ?? "unknown");
    return "failed";
  } catch (error) {
    console.error("Email was not sent:", error instanceof Error ? error.message : error);
    return "failed";
  }
}
