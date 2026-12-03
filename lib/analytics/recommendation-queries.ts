import "server-only";
import { z } from "zod";
import { MATURE_DAYS } from "@/lib/analytics/measure";
import type { Evidence } from "@/lib/analytics/recommend";
import type { CardData } from "@/components/strategies/recommendation-card";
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

/**
 * How many of the workspace's items are old enough to count: below
 * MIN_UNIVERSE the page says "not enough data yet" rather than "nothing stands out".
 */
export async function matureItemCount(workspace: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("content_items")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .lte("published_at", new Date(Date.now() - MATURE_DAYS * 86_400_000).toISOString());
  if (error) throw new Error("Could not count items");
  return count ?? 0;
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

const KIND_ORDER = { do_more: 0, do_less: 1, try: 2 } as const;

/**
 * The active recommendations, strongest first: "do more" before "do less"
 * before "try", then the most evidence. The strategies page and the
 * dashboard read them the same way.
 */
export async function activeRecommendations(workspace: string): Promise<CardData[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("recommendations")
    .select("id, kind, metric, value, evidence, phrasing, phrased_by, actual, computed_at")
    .eq("workspace_id", workspace)
    .eq("status", "active");
  if (error) throw new Error(`Could not load recommendations: ${error.message}`);
  return data
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      metric: row.metric as CardData["metric"],
      value: row.value as Record<string, string>,
      evidence: row.evidence as unknown as Evidence,
      phrasing: (row.phrasing ?? {}) as CardData["phrasing"],
      phrasedBy: row.phrased_by as CardData["phrasedBy"],
      actual: (row.actual ?? null) as CardData["actual"],
    }))
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || b.evidence.n - a.evidence.n || a.id.localeCompare(b.id));
}
