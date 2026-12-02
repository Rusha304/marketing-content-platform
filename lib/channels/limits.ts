import type { PostDraft } from "@/lib/ai/schemas";
import type { ChannelLimits } from "@/lib/channels/specs";

export interface LimitIssue {
  part: "text" | "hashtags" | "slides";
  length: number;
  max: number;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Length as the channel counts it: graphemes (what people see as characters) or UTF-16 code units. */
export function measure(text: string, graphemes: boolean): number {
  return graphemes ? [...segmenter.segment(text)].length : text.length;
}

/** The text as posted: caption, then the hashtags, then the link, each on its own line. */
export function composeText(post: Pick<PostDraft, "caption" | "hashtags" | "link">): string {
  const tags = post.hashtags.map((tag) => `#${tag}`).join(" ");
  return [post.caption, tags, post.link ?? ""].filter(Boolean).join("\n");
}

/** Where a post breaks its channel's limits; empty when it fits. */
export function checkLimits(post: Pick<PostDraft, "caption" | "hashtags" | "link" | "format" | "slides">, limits: ChannelLimits): LimitIssue[] {
  const issues: LimitIssue[] = [];
  const text = composeText(post);
  const length = measure(text, limits.graphemes);
  if (length > limits.maxLength) issues.push({ part: "text", length, max: limits.maxLength });
  else if (limits.maxBytes !== null) {
    const bytes = new TextEncoder().encode(text).length;
    if (bytes > limits.maxBytes) issues.push({ part: "text", length: bytes, max: limits.maxBytes });
  }
  if (post.hashtags.length > limits.maxHashtags) {
    issues.push({ part: "hashtags", length: post.hashtags.length, max: limits.maxHashtags });
  }
  if (post.format === "carousel") {
    const slides = post.slides?.length ?? 0;
    const allowed = limits.carousel;
    if (!allowed) issues.push({ part: "slides", length: slides, max: 0 });
    else if (slides > allowed.max) issues.push({ part: "slides", length: slides, max: allowed.max });
    else if (slides < allowed.min) issues.push({ part: "slides", length: slides, max: allowed.max });
  }
  return issues;
}
