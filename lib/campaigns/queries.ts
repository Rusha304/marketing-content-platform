import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { generationsToday } from "@/lib/ai/quota";
import { splitOfferFiles } from "@/lib/campaigns/model";
import { limits } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import { OFFER_ATTRIBUTES } from "@/lib/library/queries";

type Tables = Database["public"]["Tables"];
export type CampaignListRow = Pick<Tables["campaigns"]["Row"], "id" | "name" | "status" | "stage" | "languages" | "channels" | "created_at">;
export type PostRow = Tables["post_variants"]["Row"];
export type FlagRow = Pick<
  Tables["flags"]["Row"],
  "id" | "post_variant_id" | "kind" | "field" | "detail" | "status" | "resolution_value" | "resolved_at"
>;

export async function listCampaigns(workspace: string): Promise<CampaignListRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("campaigns")
    .select("id, name, status, stage, languages, channels, created_at")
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

/**
 * The workspace's business files that look like a one-time offer (a discount
 * or promotion dates among their facts, and nobody said they are business
 * files): new campaigns leave them out unless chosen, as create_campaign does
 * (private.looks_like_offer).
 */
export async function offerFileIds(workspace: string): Promise<Set<string>> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("facts")
    .select("source_id, sources!facts_source_id_fkey!inner(business, offer_hint_dismissed)")
    .eq("workspace_id", workspace)
    .in("attribute", [...OFFER_ATTRIBUTES])
    .neq("status", "rejected")
    .eq("sources.business", true)
    .eq("sources.offer_hint_dismissed", false)
    .limit(2000);
  if (error) throw new Error(`Could not load the offer files: ${error.message}`);
  return new Set(data.flatMap((row) => (row.source_id ? [row.source_id] : [])));
}

/**
 * The workspace's ready business fact sources: those every new campaign uses,
 * and the old offers it leaves out unless chosen.
 */
export async function businessFiles(workspace: string) {
  const supabase = await createClient();
  const [{ data, error }, offers] = await Promise.all([
    supabase
      .from("sources")
      .select("id, title, url, kind, created_at, facts(count)")
      .eq("workspace_id", workspace)
      .eq("business", true)
      .eq("role", "fact_source")
      .eq("status", "ready")
      .order("created_at", { ascending: false })
      .limit(200),
    offerFileIds(workspace),
  ]);
  if (error) throw new Error(`Could not load sources: ${error.message}`);
  return splitOfferFiles(
    data.map(({ facts, ...row }) => ({ ...row, factCount: facts[0]?.count ?? 0 })),
    offers,
  );
}

/** The workspace's ready business fact sources: what every new campaign uses (old offers aside). */
export async function factSources(workspace: string) {
  return (await businessFiles(workspace)).used;
}

export interface KeyDetail {
  id: string;
  sourceId: string;
  subject: string;
  attribute: string;
  value: string;
  /** confirmed: ready to use. agreed: both checks agree, one click confirms it. check: a person must look on the Facts page. */
  state: "confirmed" | "usable" | "agreed" | "check";
}

/** The order details are listed in: what a campaign most often turns on first. */
const DETAIL_ORDER = ["price", "discount", "promo_start_date", "promo_end_date", "feature", "terms", "location", "hours", "contact", "other"];

/**
 * The facts of the workspace's ready business fact sources, for the form's
 * key details: each with whether it can be used as it is, confirmed in one
 * click, or needs a look on the Facts page first. With `files`, the facts of
 * those files instead (the person's own files waiting for the new campaign);
 * never another campaign's.
 */
export async function keyDetails(workspace: string, files?: string[]): Promise<KeyDetail[]> {
  const supabase = await createClient();
  // The business files' details leave out old offers, which new campaigns do not use unless chosen.
  const offers = files ? new Set<string>() : await offerFileIds(workspace);
  let query = supabase
    .from("facts")
    .select("id, source_id, subject, attribute, value_text, status, needs_person, check_status, sources!inner(role, status, business, pending_campaign, mime)")
    .eq("workspace_id", workspace)
    .eq("sources.role", "fact_source")
    .eq("sources.status", "ready")
    .neq("status", "rejected");
  query = files ? query.in("source_id", files.length ? files : ["00000000-0000-0000-0000-000000000000"]).eq("sources.pending_campaign", true) : query.eq("sources.business", true);
  const { data, error } = await query.order("created_at").limit(600);
  if (error) throw new Error(`Could not load the key details: ${error.message}`);
  return data
    // A photo's or video's description helps choose pictures; it is not a detail of the offer.
    .filter((fact) => fact.source_id !== null && !offers.has(fact.source_id) && !/^(image|video)\//.test(fact.sources?.mime ?? ""))
    .map((fact) => ({
      id: fact.id,
      sourceId: fact.source_id!,
      subject: fact.subject,
      attribute: fact.attribute,
      value: fact.value_text,
      state: (fact.status === "confirmed"
        ? "confirmed"
        : fact.needs_person === false
          ? "usable"
          : fact.check_status === "agreed"
            ? "agreed"
            : "check") as KeyDetail["state"],
    }))
    .sort((a, b) => DETAIL_ORDER.indexOf(a.attribute) - DETAIL_ORDER.indexOf(b.attribute));
}

export interface CampaignFile {
  id: string;
  title: string;
  status: Tables["sources"]["Row"]["status"];
}

/**
 * The files this person dropped in the new-campaign form that no campaign has
 * taken yet, so a reload does not lose them. Swept after a day.
 */
export async function campaignFiles(workspace: string, user: string): Promise<CampaignFile[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sources")
    .select("id, title, status")
    .eq("workspace_id", workspace)
    .eq("pending_campaign", true)
    .eq("created_by", user)
    .neq("status", "uploading")
    // The newest: a file just dropped is never pushed out by older ones the form does not send.
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw new Error(`Could not load the campaign's files: ${error.message}`);
  return data.reverse();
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
