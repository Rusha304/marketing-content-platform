import type { Channel } from "@/lib/campaigns/model";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { measure } from "@/lib/channels/limits";
import type { ChannelAdapter, ValidationIssue } from "@/lib/channels/adapter";

/**
 * With CHANNELS_MOCK=1 every channel uses this: it checks the same limits,
 * waits a moment and returns a made-up post on example.test, never calling a
 * network. A caption containing "[mock-fail]" fails for good and one with
 * "[mock-retry]" fails once, so the failure paths can be tried by hand.
 */
export function mockAdapter(provider: Channel): ChannelAdapter {
  return {
    provider,
    connectType: provider === "bluesky" ? "app_password" : "oauth",
    async refreshToken(account) {
      return { ...account.tokens, expiresAt: new Date(Date.now() + 60 * 86_400_000) };
    },
    validate(post) {
      const limits = CHANNEL_LIMITS[provider];
      const issues: ValidationIssue[] = [];
      if (measure(post.text, limits.graphemes) > limits.maxLength) issues.push({ code: "text_too_long", message: "The text is too long for this channel." });
      if (post.images.length === 0) issues.push({ code: "no_images", message: "There is no image to post." });
      return issues;
    },
    async publish(account, post, state, context) {
      if (post.caption.includes("[mock-fail]")) return { status: "failed", retryable: false, error: "The mock channel refused this post." };
      if (post.caption.includes("[mock-retry]") && !state.retried) {
        await context.checkpoint({ ...state, retried: true });
        return { status: "failed", retryable: true, error: "The mock channel was busy." };
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      await context.checkpoint({ ...state, finalSent: true });
      const id = crypto.randomUUID();
      return { status: "published", externalId: `mock-${id}`, permalink: `https://example.test/${provider}/${account.externalId}/${id}` };
    },
  };
}
