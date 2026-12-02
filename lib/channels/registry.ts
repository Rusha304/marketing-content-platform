import "server-only";
import type { Channel } from "@/lib/campaigns/model";
import type { ChannelAdapter } from "@/lib/channels/adapter";
import { blueskyAdapter } from "@/lib/channels/adapters/bluesky";
import { facebookAdapter } from "@/lib/channels/adapters/facebook";
import { instagramAdapter } from "@/lib/channels/adapters/instagram";
import { linkedinAdapter } from "@/lib/channels/adapters/linkedin";
import { mockAdapter } from "@/lib/channels/adapters/mock";
import { env } from "@/lib/env";

const REAL: Record<Channel, ChannelAdapter> = {
  bluesky: blueskyAdapter,
  linkedin: linkedinAdapter,
  instagram: instagramAdapter,
  facebook: facebookAdapter,
};

/** The adapter for a channel: the mock one when CHANNELS_MOCK=1, so nothing reaches a network. */
export function adapterFor(provider: Channel, overrides?: Partial<Record<Channel, ChannelAdapter>>): ChannelAdapter {
  return overrides?.[provider] ?? (env().CHANNELS_MOCK ? mockAdapter(provider) : REAL[provider]);
}
