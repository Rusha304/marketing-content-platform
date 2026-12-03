import type { ItemInput } from "@/lib/analytics/measure";
import type { Tone } from "@/lib/analytics/taxonomy";
import { engagementsOf } from "@/lib/channels/analytics";
import type { Database } from "@/lib/db/types";

type ItemRow = Pick<
  Database["public"]["Tables"]["content_items"]["Row"],
  | "id"
  | "social_account_id"
  | "provider"
  | "published_at"
  | "media_kind"
  | "content_type"
  | "language"
  | "campaign_id"
  | "latest_views"
  | "latest_likes"
  | "latest_comments"
  | "latest_shares"
  | "latest_saves"
>;

/** The columns measuring needs, for selects. */
export const ITEM_COLUMNS =
  "id, social_account_id, provider, published_at, media_kind, content_type, language, campaign_id, latest_views, latest_likes, latest_comments, latest_shares, latest_saves";

/** Rows as the measuring code takes them. Bluesky counts no views, so it is judged by engagements. */
export function toInputs(rows: readonly ItemRow[], tones: ReadonlyMap<string, Tone | null> = new Map()): ItemInput[] {
  return rows.map((row) => ({
    id: row.id,
    accountId: row.social_account_id,
    provider: row.provider,
    publishedAt: new Date(row.published_at),
    mediaKind: row.media_kind,
    contentType: row.content_type,
    language: row.language,
    campaignId: row.campaign_id,
    tone: row.campaign_id ? (tones.get(row.campaign_id) ?? null) : null,
    views: row.latest_views,
    engagements: engagementsOf({ likes: row.latest_likes, comments: row.latest_comments, shares: row.latest_shares, saves: row.latest_saves }),
    primary: row.provider === "bluesky" ? "engagements" : "views",
  }));
}
