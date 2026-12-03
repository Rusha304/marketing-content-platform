import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { generationsToday } from "@/lib/ai/quota";
import { limits } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

type Tables = Database["public"]["Tables"];
export type CampaignListRow = Pick<Tables["campaigns"]["Row"], "id" | "name" | "status" | "languages" | "channels" | "created_at">;
export type PostRow = Tables["post_variants"]["Row"];
export type FlagRow = Pick<
  Tables["flags"]["Row"],
  "id" | "post_variant_id" | "kind" | "field" | "detail" | "status" | "resolution_value" | "resolved_at"
>;

export async function listCampaigns(workspace: string): Promise<CampaignListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaigns")
    .select("id, name, status, languages, channels, created_at")
    .eq("workspace_id", workspace)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`Could not load campaigns: ${error.message}`);
  return data;
}

/** A campaign with its latest brief, posts, flags, sources and the details people confirmed for it. */
export async function getCampaign(workspace: string, id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [campaign, brief, posts, flags, sources, facts] = await Promise.all([
    supabase.from("campaigns").select("*").eq("workspace_id", workspace).eq("id", id).maybeSingle(),
    supabase.from("briefs").select("content, version, created_at").eq("campaign_id", id).order("version", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("post_variants").select("*").eq("campaign_id", id).order("language").order("channel"),
    supabase
      .from("flags")
      .select("id, post_variant_id, kind, field, detail, status, resolution_value, resolved_at")
      .eq("campaign_id", id)
      .order("created_at"),
    supabase.from("campaign_sources").select("source_id, sources(id, title, url)").eq("campaign_id", id),
    supabase
      .from("facts")
      .select("id, attribute, value_text, status, created_at")
      .eq("campaign_id", id)
      .order("created_at"),
  ]);
  if (campaign.error || brief.error || posts.error || flags.error || sources.error || facts.error) {
    throw new Error("Could not load the campaign");
  }
  if (!campaign.data) notFound();
  return {
    campaign: campaign.data,
    brief: brief.data,
    posts: posts.data,
    flags: flags.data,
    sources: sources.data.map((row) => row.sources).filter((source) => source !== null),
    confirmedFacts: facts.data,
  };
}

/** The workspace's ready fact sources, to choose from when creating a campaign. */
export async function factSources(workspace: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sources")
    .select("id, title, url, kind, created_at, facts(count)")
    .eq("workspace_id", workspace)
    .eq("role", "fact_source")
    .eq("status", "ready")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Could not load sources: ${error.message}`);
  return data.map(({ facts, ...row }) => ({ ...row, factCount: facts[0]?.count ?? 0 }));
}

/** How many generations the workspace has left today, as an estimate. */
export async function generationQuota(workspace: string) {
  const supabase = await createClient();
  const used = await generationsToday(supabase, workspace);
  return { used, limit: limits.ai.dailyGenerations, left: Math.max(0, limits.ai.dailyGenerations - used) };
}

/** Claims are stored as the writer returned them; anything else in the column is left out rather than trusted. */
function claimsOf(value: unknown): { text: string; factId: string | null }[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) =>
    item && typeof item === "object" && typeof (item as { text?: unknown }).text === "string"
      ? [{ text: (item as { text: string }).text, factId: typeof (item as { factId?: unknown }).factId === "string" ? (item as { factId: string }).factId : null }]
      : [],
  );
}

/** A campaign's posts in every language, the notes on how each language was written, and the facts the posts cite. */
export async function getLanguageComparison(workspace: string, id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [campaign, posts, notes] = await Promise.all([
    supabase.from("campaigns").select("id, name, languages, channels").eq("workspace_id", workspace).eq("id", id).maybeSingle(),
    supabase
      .from("post_variants")
      .select("id, language, channel, headline, caption, hashtags, link, claims")
      .eq("workspace_id", workspace)
      .eq("campaign_id", id)
      .order("language")
      .order("channel"),
    supabase.from("campaign_language_notes").select("language, formality, notes").eq("workspace_id", workspace).eq("campaign_id", id),
  ]);
  if (campaign.error || posts.error || notes.error) throw new Error("Could not load the campaign's languages");
  if (!campaign.data) notFound();
  const rows = posts.data.map((post) => ({ ...post, claims: claimsOf(post.claims) }));
  const cited = [...new Set(rows.flatMap((post) => post.claims.flatMap((claim) => (claim.factId ? [claim.factId] : []))))].slice(0, 200);
  const facts = cited.length
    ? await supabase
        .from("facts")
        .select("id, subject, attribute, value_text, value_number, currency, value_date")
        .eq("workspace_id", workspace)
        .in("id", cited)
        .order("created_at")
    : { data: [], error: null };
  if (facts.error) throw new Error("Could not load the campaign's facts");
  return {
    campaign: campaign.data,
    posts: rows,
    notes: notes.data,
    facts: (facts.data ?? []).map((row) => ({
      id: row.id,
      subject: row.subject,
      attribute: row.attribute,
      valueText: row.value_text,
      valueNumber: row.value_number === null ? null : Number(row.value_number),
      currency: row.currency,
      valueDate: row.value_date,
    })),
  };
}
