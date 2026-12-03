import "server-only";
import { z } from "zod";
import type { Evidence } from "@/lib/analytics/recommend";
import { isContentType, isTone, type ContentType, type Tone } from "@/lib/analytics/taxonomy";
import { CHANNELS, canonicalLanguage, type Channel } from "@/lib/campaigns/model";
import { createClient } from "@/lib/db/server";

export interface RecommendationPrefill {
  recommendation: string;
  value: Record<string, string>;
  contentType: ContentType | null;
  tone: Tone | null;
  languages: string[] | null;
  channels: Channel[] | null;
  slots: Evidence["slots"];
}

/** What "Create campaign from this" fills in, from one of the workspace's own recommendations. */
export async function recommendationPrefill(workspace: string, id: string | null): Promise<RecommendationPrefill | null> {
  if (!id || !z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.from("recommendations").select("id, value, evidence").eq("workspace_id", workspace).eq("id", id).maybeSingle();
  if (error || !data) return null;
  const value = (data.value ?? {}) as Record<string, string>;
  const evidence = data.evidence as unknown as Evidence;
  const language = value.language ? canonicalLanguage(value.language) : null;
  const channel = (CHANNELS as readonly string[]).includes(value.provider ?? "") ? (value.provider as Channel) : null;
  return {
    recommendation: data.id,
    value,
    contentType: isContentType(value.content_type) ? value.content_type : null,
    tone: isTone(value.tone) ? value.tone : null,
    languages: language ? [language] : null,
    channels: channel ? [channel] : null,
    slots: Array.isArray(evidence?.slots) ? evidence.slots.slice(0, 3) : [],
  };
}
