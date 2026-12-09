import { isExcluded, type CampaignRow, type ContextFact, type ContextSnapshot } from "@/lib/campaigns/context";
import { filledValue, sameWords } from "@/lib/campaigns/format";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { placeholder, placeholdersIn, type ChecklistField } from "@/lib/facts/placeholders";

/**
 * A detail confirmed for a campaign fills its placeholder in every post that
 * still has one, in that post's language, however it was confirmed: supplied
 * and saved for the campaign, or a fact the post waited for confirmed on the
 * Facts page, in the form's key details or chosen in a conflict. check_post
 * calls this first, and every way of confirming queues check_post for the
 * posts still asking.
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];
type FlagRow = Pick<Database["public"]["Tables"]["flags"]["Row"], "id" | "kind" | "field" | "status" | "detail" | "resolution_value">;

interface ConfirmedFact {
  id: string;
  source_id: string | null;
  campaign_id: string | null;
  attribute: string;
  status: Database["public"]["Enums"]["fact_status"];
  needs_person: boolean | null;
  value_text: string;
  value_number: number | null;
  currency: string | null;
  value_date: string | null;
  updated_at: string;
}

const FACT_COLUMNS = "id, source_id, campaign_id, attribute, status, needs_person, value_text, value_number, currency, value_date, updated_at";

/** The details a fact can fill: every checklist field but the link, which comes from the campaign form. */
type Fillable = Exclude<ChecklistField, "link">;
const FILLABLE: readonly Fillable[] = [
  "price",
  "discount",
  "promo_start_date",
  "promo_end_date",
  "feature",
  "terms",
  "contact",
  "location",
  "hours",
];

/** How a value is longest written into a post, as when a person supplies it. */
const MAX_VALUE = 300;


/**
 * The one value to fill a field with from the campaign's files, or none when
 * it is not clear which. Only the facts the post waited for count (`facts`):
 * while one of them still waits for a person nothing is filled, and the
 * confirmed ones must agree, or a person chooses. A confirmed fact the post
 * never waited for (another subject's terms, say) is never taken.
 */
function pick(facts: ConfirmedFact[], ownWaiting: boolean): ConfirmedFact | null {
  if (ownWaiting) return null;
  const confirmed = facts.filter((fact) => fact.status === "confirmed" || (fact.status === "extracted" && !fact.needs_person));
  const first = confirmed[0];
  if (!first) return null;
  return confirmed.every((fact) => sameWords(fact.value_text, first.value_text)) ? first : null;
}

/** The facts a post waited for, by field: named on its flags, and those generation found waiting (the snapshot). */
function waitedFor(campaign: CampaignRow, flags: FlagRow[], fields: Fillable[]): Map<Fillable, string[]> {
  const awaiting = (campaign.context as Partial<ContextSnapshot> | null)?.awaiting ?? {};
  return new Map(
    fields.map((field) => {
      // A check rewrites the flag's list (once one fact is confirmed it may name only that one), so
      // generation's list counts as well: a fact still waiting there keeps the choice open.
      const named = flags
        .filter((flag) => flag.kind === "missing_fact" && flag.field === field)
        .flatMap((flag) => ((flag.detail as { facts?: unknown } | null)?.facts as unknown[] | undefined) ?? []);
      const ids = [...named, ...((awaiting[field] ?? []) as unknown[])].filter((id): id is string => typeof id === "string");
      return [field, [...new Set(ids)]];
    }),
  );
}

async function confirmedFacts(db: ServiceClient, campaign: CampaignRow, fields: Fillable[], waited: Map<Fillable, string[]>) {
  const ids = [...new Set([...waited.values()].flat())];
  const [manual, sources, own] = await Promise.all([
    db
      .from("facts")
      .select(FACT_COLUMNS)
      .eq("campaign_id", campaign.id)
      .is("source_id", null)
      .eq("status", "confirmed")
      .in("attribute", fields)
      .order("updated_at", { ascending: false })
      .limit(50),
    db.from("campaign_sources").select("source_id").eq("campaign_id", campaign.id),
    db.from("sources").select("id").eq("campaign_id", campaign.id),
  ]);
  if (manual.error || sources.error) throw new Error("Could not read the campaign's confirmed details");
  const sourceIds = sources.data.map((row) => row.source_id);
  // The waited-for facts in whatever state they are now, from the campaign's files only.
  const fromFiles =
    ids.length && sourceIds.length
      ? await db
          .from("facts")
          .select(FACT_COLUMNS)
          .eq("workspace_id", campaign.workspace_id)
          .in("id", ids)
          .in("source_id", sourceIds)
          .in("attribute", fields)
          .order("updated_at", { ascending: false })
      : { data: [], error: null };
  if (fromFiles.error) throw new Error(`Could not read the campaign's confirmed facts: ${fromFiles.error.message}`);
  const ownIds = (own.data ?? []).map((row) => row.id).filter((id) => sourceIds.includes(id));
  const waiting = ownIds.length
    ? await db.from("facts").select("id, attribute").in("source_id", ownIds).in("attribute", fields).eq("status", "extracted").eq("needs_person", true)
    : { data: [], error: null };
  if (waiting.error) throw new Error(waiting.error.message);
  const usable = (fact: { id: string; attribute: string }) => !isExcluded(campaign, fact);
  return {
    manual: (manual.data as ConfirmedFact[]).filter(usable),
    files: (fromFiles.data as ConfirmedFact[]).filter(usable),
    ownWaiting: (waiting.data as { id: string; attribute: string }[]).filter(usable),
  };
}

/**
 * The values filled in from a file's fact (their flag names it as
 * detail.filled_from), each with whether that fact, as it is now, still gives
 * the value in this language. A fact corrected or rejected since leaves the
 * old value in the post with nothing behind it.
 */
export function filledFromFiles(
  flags: Pick<FlagRow, "kind" | "field" | "status" | "detail" | "resolution_value">[],
  facts: ContextFact[],
  language: string,
): { field: ChecklistField; value: string; backed: boolean }[] {
  return flags.flatMap((flag) => {
    const from = (flag.detail as { filled_from?: unknown } | null)?.filled_from;
    if (flag.kind !== "missing_fact" || flag.status !== "resolved" || typeof from !== "string" || !flag.resolution_value) return [];
    const field = flag.field as ChecklistField;
    const fact = facts.find((candidate) => candidate.id === from && candidate.attribute === field);
    const now = fact
      ? filledValue({ value_text: fact.valueText, value_number: fact.valueNumber, currency: fact.currency, value_date: fact.valueDate }, field, language)
      : null;
    return [{ field, value: flag.resolution_value, backed: now !== null && sameWords(now, flag.resolution_value) }];
  });
}

/** Each string of the words written for the graphic, with `replace` applied. */
function mapImageText(value: Json, replace: (text: string) => string): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, text]) => [key, typeof text === "string" ? replace(text) : (text ?? null)]));
}

function mapSlides(value: Json, replace: (text: string) => string): Json {
  if (!Array.isArray(value)) return value;
  return value.map((slide) => {
    if (!slide || typeof slide !== "object" || Array.isArray(slide)) return slide;
    const next: { [key: string]: Json | undefined } = { ...slide };
    if (typeof slide.headline === "string") next.headline = replace(slide.headline);
    if (typeof slide.body === "string") next.body = replace(slide.body);
    return next as Json;
  });
}

/**
 * Fills the placeholders of details now confirmed for the campaign in this
 * post (its copy, the words for its graphic and text typed into its design),
 * records each as supplied on the post's flag, and returns what it filled.
 * `row` is updated in place. A post being rewritten, or in review or further
 * along, is left alone: the rewrite is checked again, and an approved post
 * keeps the version that was approved.
 */
export async function fillConfirmedDetails(
  db: ServiceClient,
  campaign: CampaignRow,
  row: PostRow,
  flags: FlagRow[],
  text: string,
): Promise<{ field: ChecklistField; value: string }[]> {
  if (row.busy || !["draft", "changes_requested"].includes(row.status)) return [];
  const fields = placeholdersIn(text).filter((field): field is Fillable => (FILLABLE as readonly string[]).includes(field));
  if (fields.length === 0) return [];
  const waited = waitedFor(campaign, flags, fields);
  const found = await confirmedFacts(db, campaign, fields, waited);
  const values = new Map<ChecklistField, { value: string; fact: ConfirmedFact }>();
  for (const field of fields) {
    const ids = waited.get(field) ?? [];
    // The newest detail confirmed for this campaign; else one clear value from the facts the post waited for.
    const manual = found.manual.find((fact) => fact.attribute === field) ?? null;
    const fact = manual ?? pick(found.files.filter((fact) => fact.attribute === field && ids.includes(fact.id)), found.ownWaiting.some((fact) => fact.attribute === field));
    if (!fact) continue;
    const value = filledValue(fact, field, row.language);
    if (!value || value.length > MAX_VALUE || value.includes("{{")) continue;
    values.set(field, { value, fact });
  }
  if (values.size === 0) return [];

  const replace = (input: string) => {
    let output = input;
    for (const [field, { value }] of values) output = output.replaceAll(placeholder(field), value);
    return output;
  };
  // A value from a file is cited like any fact the post states, so a later
  // correction or rejection of that fact checks the post again.
  const claims = Array.isArray(row.claims) ? row.claims : [];
  const cite = [...values.values()]
    .filter(({ fact }) => fact.source_id !== null)
    .map(({ value, fact }) => ({ text: value, factId: fact.id }))
    .filter((claim) => !claims.some((own) => JSON.stringify(own) === JSON.stringify(claim)));
  const next = {
    headline: replace(row.headline),
    caption: replace(row.caption),
    cta: replace(row.cta),
    slides: mapSlides(row.slides, replace),
    image_text: mapImageText(row.image_text, replace),
    // At most 60, as a writer lists them; the flag keeps the tie when there is no room.
    ...(cite.length ? { claims: [...claims, ...cite].slice(0, 60) } : {}),
  };
  const updated = await db
    .from("post_variants")
    .update(next as Database["public"]["Tables"]["post_variants"]["Update"])
    .eq("id", row.id)
    .in("status", ["draft", "changes_requested"])
    .eq("busy", false)
    .select("id");
  if (updated.error) throw new Error(`Could not fill the post's confirmed details: ${updated.error.message}`);
  // Taken for review or a rewrite meanwhile: nothing changed, and that path checks it again.
  if (updated.data.length === 0) return [];
  Object.assign(row, next);

  // Text typed into the post's graphic gets the value too.
  const design = await db.from("designs").select("id, scene, revision").eq("post_variant_id", row.id).maybeSingle();
  if (design.error) throw new Error(`Could not read the design: ${design.error.message}`);
  const scene = design.data?.scene as { text?: Record<string, unknown> } | null | undefined;
  if (design.data && scene && scene.text && typeof scene.text === "object") {
    const typed = Object.fromEntries(Object.entries(scene.text).map(([key, value]) => [key, typeof value === "string" ? replace(value) : value]));
    if (JSON.stringify(typed) !== JSON.stringify(scene.text)) {
      const saved = await db
        .from("designs")
        .update({ scene: { ...scene, text: typed } as NonNullable<Json>, revision: design.data.revision + 1, updated_at: new Date().toISOString() })
        .eq("id", design.data.id)
        .eq("revision", design.data.revision);
      if (saved.error) throw new Error(`Could not fill the design's confirmed details: ${saved.error.message}`);
    }
  }

  // Recorded on the post's flag. A value a person confirmed for this campaign
  // counts as supplied; one from a file names its fact (filled_from), so the
  // checks compare it with that fact rather than take it as given.
  const now = new Date().toISOString();
  for (const [field, { value, fact }] of values) {
    const filledFrom = fact.source_id !== null ? { filled_from: fact.id } : {};
    const mine = flags.filter((flag) => flag.kind === "missing_fact" && flag.field === field);
    const open = mine.filter((flag) => flag.status === "open");
    const target = open.length ? open : mine.slice(0, 1);
    for (const flag of target) {
      const detail: { [key: string]: Json | undefined } = { ...((flag.detail as { [key: string]: Json } | null) ?? {}), filled_from: undefined, ...filledFrom };
      const closed = await db
        .from("flags")
        .update({ status: "resolved", resolution_value: value, resolved_by: null, resolved_at: now, detail })
        .eq("id", flag.id);
      if (closed.error) throw new Error(`Could not close a flag: ${closed.error.message}`);
      Object.assign(flag, { status: "resolved", resolution_value: value, detail });
    }
    if (target.length === 0) {
      const inserted = await db.from("flags").insert({
        workspace_id: row.workspace_id,
        campaign_id: row.campaign_id,
        post_variant_id: row.id,
        kind: "missing_fact",
        field,
        status: "resolved",
        resolution_value: value,
        resolved_at: now,
        detail: filledFrom,
      });
      if (inserted.error) throw new Error(`Could not record a supplied detail: ${inserted.error.message}`);
    }
  }
  return [...values].map(([field, { value }]) => ({ field, value }));
}
