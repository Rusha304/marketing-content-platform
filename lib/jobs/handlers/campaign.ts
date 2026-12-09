import { z } from "zod";
import { campaignOptions, draftCampaign, polishPost, rewritePost, transcreateCampaign } from "@/lib/ai/campaign";
import type { RouterDeps } from "@/lib/ai/router";
import { CampaignOption, type Adaptation, type PostDraft } from "@/lib/ai/schemas";
import { generationsToday } from "@/lib/ai/quota";
import { labelPost } from "@/lib/analytics/label-post";
import { gatherContext, savedContext, type CampaignRow, type GenerationContext } from "@/lib/campaigns/context";
import { chooseTemplate, type FactAttributeName, type TemplateKey } from "@/lib/campaigns/model";
import { checkLimits } from "@/lib/channels/limits";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import type { Database, Json } from "@/lib/db/types";
import { pickBadge } from "@/lib/design/badge";
import { placeholdersIn, unknownTokens, withoutPlaceholders, type ChecklistField } from "@/lib/facts/placeholders";
import { extractClaims, unmatchedClaims } from "@/lib/facts/verify";
import { fillConfirmedDetails, filledFromFiles } from "@/lib/jobs/handlers/confirmed";
import { copyFields, excludedMentions, typedText, type TypedText } from "@/lib/jobs/handlers/copy";
import { afterWriting, draftOf, finishCampaign, refreshStage, resume, settled } from "@/lib/jobs/handlers/pipeline";
import { replaceStatementFlags, rewriteProblems, STATEMENT_ROUNDS, unsupportedIn, type Unsupported } from "@/lib/jobs/handlers/statements";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import { addressToCheck, checkUrl, ownDomainsFrom } from "@/lib/security/url-check";
import { detectSignals } from "@/lib/review/signals";

export { excludedMentions };

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];
type PostInsert = Database["public"]["Tables"]["post_variants"]["Insert"];

const CampaignPayload = z.object({ campaign_id: z.uuid() });
const LanguagePayload = CampaignPayload.extend({ language: z.string().min(2).max(35) });
const PostPayload = z.object({ post_id: z.uuid(), campaign_id: z.uuid() });
const RewritePayload = PostPayload.extend({ instruction: z.string().max(300) });

/** The instruction the app gives itself when a post is over its channel's limit. */
export const SHORTEN = "__shorten__";
const SHORTEN_INSTRUCTION =
  "Make the post shorter so the caption, hashtags and link fit the channel's length limit. Keep every fact, citation and placeholder token.";

/** Lets tests supply language models (embeddings follow AI_MOCK); the job runner uses the defaults. */
export type GenerationDeps = Omit<RouterDeps, "db">;
let testDeps: GenerationDeps = {};
export function setGenerationDepsForTests(deps: GenerationDeps) {
  testDeps = deps;
}

async function loadCampaign(db: ServiceClient, workspaceId: string, id: string): Promise<CampaignRow | null> {
  const { data, error } = await db.from("campaigns").select("*").eq("id", id).eq("workspace_id", workspaceId).maybeSingle();
  if (error) throw new Error(`Could not load the campaign: ${error.message}`);
  return data;
}

async function enqueue(db: ServiceClient, workspaceId: string, job: Database["public"]["Enums"]["job_type"], payload: NonNullable<Json>, key: string) {
  const { error } = await db.rpc("enqueue_job", { ws: workspaceId, job, job_payload: payload, key });
  if (error) throw new Error(`Could not queue ${job}: ${error.message}`);
}

function postRow(campaign: CampaignRow, post: PostDraft): PostInsert {
  return {
    workspace_id: campaign.workspace_id,
    campaign_id: campaign.id,
    channel: post.channel,
    language: post.language,
    format: post.format,
    headline: post.headline,
    caption: post.caption,
    cta: post.cta,
    link: post.link,
    hashtags: post.hashtags,
    slides: (post.slides ?? []) as NonNullable<Json>,
    claims: post.claims as NonNullable<Json>,
    template_key: post.templateKey,
    asset_id: post.assetId,
    checked_at: null,
    shortened: false,
    busy: false,
    concept: (post.concept ?? {}) as NonNullable<Json>,
    image_text: (post.imageText ?? {}) as NonNullable<Json>,
    // Every new post is checked (its words, then every sentence against the
    // facts) and, unless the workspace skips it, waits for a person to read it
    // before the AI pipeline designs it.
    review_state: "written",
    review_round: 0,
    review: {},
    alt_text: null,
    revealed_at: null,
  };
}


/**
 * The template each post starts on (see chooseTemplate). The model's own pick
 * is not used: the content type (the campaign's, else the one the writer chose
 * for the post), the post's format and photo, and whether it states an offer
 * decide. An offer counts only when a badge can be
 * drawn for it (the same test the graphic uses), so an offer template always
 * has its offer to show.
 */
async function startingTemplates(db: ServiceClient, campaign: CampaignRow, posts: PostDraft[]): Promise<TemplateKey[]> {
  const ids = [...new Set(posts.flatMap((post) => post.claims.flatMap((claim) => (claim.factId ? [claim.factId] : []))))];
  const facts = new Map<string, { attribute: string; status: string }>();
  if (ids.length > 0) {
    const { data, error } = await db.from("facts").select("id, attribute, status").in("id", ids);
    if (error) throw new Error(`Could not read the posts' facts: ${error.message}`);
    for (const fact of data) facts.set(fact.id, { attribute: fact.attribute, status: fact.status });
  }
  return posts.map((post) => {
    const claims = post.claims.flatMap((claim) => (claim.factId ? [{ text: claim.text, factId: claim.factId }] : []));
    const slides = (post.slides ?? []).flatMap((slide) => [slide.headline ?? "", slide.body ?? ""]);
    const copy = [post.headline, post.caption, post.cta, ...slides].join("\n");
    return chooseTemplate({
      format: post.format,
      hasImage: post.assetId !== null,
      contentType: campaign.content_type ?? post.concept?.type ?? null,
      tone: campaign.tone,
      hasOffer: pickBadge(claims, facts, copy) !== null,
    });
  });
}

/** Replaces one language's posts (so running a step twice is harmless) and queues their checks. */
/** The campaign's options as stored; anything malformed is dropped. */
function optionsOf(value: Json | null): CampaignOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((option) => {
    const parsed = CampaignOption.safeParse(option);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Every channel's post is the same post: one headline and one set of words
 * for the graphic, whatever the writer did with each channel's caption. The
 * shared words come from the picked option (or, in another language, from
 * its first post), and the claims they state come with them.
 */
function oneLook(posts: PostDraft[], chosen: Pick<PostDraft, "headline" | "imageText" | "claims"> | null): PostDraft[] {
  const lead = chosen ?? posts[0];
  if (!lead) return posts;
  return posts.map((post) => {
    const claims = [...post.claims];
    for (const claim of lead.claims) if (!claims.some((own) => own.text === claim.text)) claims.push(claim);
    return {
      ...post,
      headline: lead.headline,
      ...(lead.imageText ? { imageText: { ...lead.imageText } } : {}),
      claims: claims.slice(0, 60),
    };
  });
}

async function savePosts(db: ServiceClient, campaign: CampaignRow, language: string, posts: PostDraft[]) {
  const templates = await startingTemplates(db, campaign, posts);
  const removed = await db.from("post_variants").delete().eq("campaign_id", campaign.id).eq("language", language);
  if (removed.error) throw new Error(`Could not clear old posts: ${removed.error.message}`);
  const rows = posts.map((post, index) => ({ ...postRow(campaign, post), template_key: templates[index]! }));
  const inserted = await db.from("post_variants").insert(rows).select("id");
  if (inserted.error) throw new Error(`Could not save posts: ${inserted.error.message}`);
  // The words are checked first; check_copy then checks every sentence and
  // hands the post on to the designer (afterWriting) once a person asked for
  // it, or straight away where the workspace skips that step.
  for (const post of inserted.data) {
    await enqueue(db, campaign.workspace_id, "check_post", { post_id: post.id, campaign_id: campaign.id }, `check_post:${post.id}`);
  }
  await refreshStage(db, campaign);
}

/** Whether a fact check for one of the campaign's sources (or the workspace's conflicts) is running or due now. */
async function factChecksUnderway(db: ServiceClient, campaign: CampaignRow): Promise<boolean> {
  const sources = await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign.id);
  if (sources.error) throw new Error(`Could not read the campaign's sources: ${sources.error.message}`);
  const ids = new Set(sources.data.map((row) => row.source_id));
  const soon = Date.now() + 30_000;
  const { data, error } = await db
    .from("jobs")
    .select("payload, status, run_at")
    .eq("workspace_id", campaign.workspace_id)
    .eq("type", "crosscheck_facts")
    .in("status", ["queued", "running"]);
  if (error) throw new Error(`Could not read fact checks: ${error.message}`);
  return data.some((check) => {
    const payload = check.payload as { source?: unknown; scope?: unknown };
    const relevant = payload.scope === "conflicts" || (typeof payload.source === "string" && ids.has(payload.source));
    return relevant && (check.status === "running" || new Date(check.run_at).getTime() <= soon);
  });
}

/** Postgres's code for a row a check constraint refuses. */
const CHECK_VIOLATION = "23514";

/** How one language's posts were adapted, for the language comparison. Replaced when the language is written again. */
export async function saveNotes(db: ServiceClient, campaign: CampaignRow, language: string, adaptation: Adaptation | null) {
  if (!adaptation) {
    await db.from("campaign_language_notes").delete().eq("campaign_id", campaign.id).eq("language", language);
    return;
  }
  const row = {
    workspace_id: campaign.workspace_id,
    campaign_id: campaign.id,
    language,
    formality: adaptation.formality,
    notes: adaptation.notes as unknown as NonNullable<Json>,
  };
  const { error } = await db.from("campaign_language_notes").upsert(row, { onConflict: "campaign_id,language" });
  if (error?.code === CHECK_VIOLATION) {
    // The posts are already saved and the notes only explain them. Failing
    // here would write the posts again on every retry, from the same cached
    // reply, until the campaign failed; the register is kept without notes.
    console.warn(`Language notes for ${language} left out: ${error.message}`);
    const bare = await db.from("campaign_language_notes").upsert({ ...row, notes: [] }, { onConflict: "campaign_id,language" });
    if (bare.error) throw new Error(`Could not save the language notes: ${bare.error.message}`);
    return;
  }
  if (error) throw new Error(`Could not save the language notes: ${error.message}`);
}

async function generating(db: ServiceClient, campaign: CampaignRow) {
  if (campaign.status === "needs_model") {
    await db.from("campaigns").update({ status: "generating", error_code: null, error_params: {} }).eq("id", campaign.id);
  }
}

/**
 * Step 1: gather the grounding, work out missing details, and draft the brief
 * and every post in the first language. Starting again (Retry) replaces
 * everything written before.
 */
export async function generateCampaign({ db, job, deadline }: JobContext) {
  const { campaign_id } = CampaignPayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  if (!campaign || !["generating", "needs_model"].includes(campaign.status)) return;
  // A source read moments ago may still be having its facts checked; until
  // then they all wait for a person. A check that is not about to run is not
  // waited for: facts it has not reached simply stay gated.
  if (await factChecksUnderway(db, campaign)) throw new RetryLaterError("Waiting for the sources' facts to be checked", 5);
  await generating(db, campaign);

  // Writing every post again replaces them. A post that went to review or further meanwhile is never
  // deleted: the campaign is handed back as it was (write_campaign_again also marks them busy, which review
  // refuses, so this only guards against a path that missed that).
  const reviewed = await db
    .from("post_variants")
    .select("id")
    .eq("campaign_id", campaign.id)
    .not("status", "in", "(draft,changes_requested)")
    .limit(1);
  if (reviewed.error) throw new Error(`Could not read posts: ${reviewed.error.message}`);
  if (reviewed.data.length > 0) {
    await db.from("post_variants").update({ busy: false }).eq("campaign_id", campaign.id);
    await db.from("campaigns").update({ status: "ready", stage: "ready", error_code: null, error_params: {} }).eq("id", campaign.id);
    return;
  }
  await db.from("campaigns").update({ stage: "writing" }).eq("id", campaign.id);
  campaign.stage = "writing";
  // No campaign-wide backgrounds any more: a composed layout draws its own page, and a post with no
  // photo gets an illustration of its own (design_post). The job stays for any already queued.

  const { context, snapshot } = await gatherContext(db, campaign);
  const [primary, ...others] = campaign.languages;

  // One post for the whole campaign: first a few options for it. A person
  // picks one (choose_campaign_option queues this job again); where the
  // workspace skips that step, the first option is taken at once.
  let options = optionsOf(campaign.options);
  if (options.length === 0) {
    options = await campaignOptions(context, primary!, { db, deadline, ...testDeps });
    const stored = await db.from("campaigns").update({ options: options as unknown as NonNullable<Json> }).eq("id", campaign.id);
    if (stored.error) throw new Error(`Could not save the post's options: ${stored.error.message}`);
  }
  let choice = campaign.chosen_option;
  if (choice === null) {
    if (campaign.pause_after_writing && !campaign.written_released_at) {
      const paused = await db.from("campaigns").update({ stage: "written" }).eq("id", campaign.id);
      if (paused.error) throw new Error(`Could not show the post's options: ${paused.error.message}`);
      return;
    }
    choice = 0;
    const taken = await db.from("campaigns").update({ chosen_option: 0, written_released_at: new Date().toISOString() }).eq("id", campaign.id);
    if (taken.error) throw new Error(`Could not take the first option: ${taken.error.message}`);
  }
  const chosen = options[Math.min(choice, options.length - 1)] ?? null;
  const draft = await draftCampaign(context, primary!, { db, deadline, ...testDeps }, chosen);
  draft.posts = oneLook(draft.posts, chosen);

  const previous = await db.from("briefs").select("version").eq("campaign_id", campaign.id).order("version", { ascending: false }).limit(1);
  const version = (previous.data?.[0]?.version ?? 0) + 1;
  const brief = await db.from("briefs").insert({
    workspace_id: campaign.workspace_id,
    campaign_id: campaign.id,
    version,
    content: { ...draft.brief, missing: draft.missing } as NonNullable<Json>,
  });
  if (brief.error) throw new Error(`Could not save the brief: ${brief.error.message}`);
  const saved = await db.from("campaigns").update({ context: snapshot as unknown as NonNullable<Json> }).eq("id", campaign.id);
  if (saved.error) throw new Error(`Could not save the campaign's grounding: ${saved.error.message}`);

  // A fresh start: earlier posts and notes of every language go.
  await db.from("post_variants").delete().eq("campaign_id", campaign.id);
  await db.from("campaign_language_notes").delete().eq("campaign_id", campaign.id);
  await savePosts(db, campaign, primary!, draft.posts);
  await saveNotes(db, campaign, primary!, draft.adaptation);
  for (const language of others) {
    await enqueue(db, campaign.workspace_id, "transcreate_campaign", { campaign_id: campaign.id, language }, `transcreate_campaign:${campaign.id}:${language}`);
  }
}

/** Step 2, per further language: the posts written natively from the brief and the facts. */
export async function transcreateCampaignJob({ db, job, deadline }: JobContext) {
  const { campaign_id, language } = LanguagePayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  if (!campaign || !["generating", "needs_model"].includes(campaign.status)) return;
  await generating(db, campaign);
  const context = await savedContext(db, campaign);
  const brief = await db.from("briefs").select("content").eq("campaign_id", campaign.id).order("version", { ascending: false }).limit(1).single();
  if (brief.error) throw new Error(`Could not read the brief: ${brief.error.message}`);
  // The post a person picked, written natively in this language; one look on every channel.
  const options = optionsOf(campaign.options);
  const chosen = campaign.chosen_option === null ? null : (options[Math.min(campaign.chosen_option, options.length - 1)] ?? null);
  const { posts, adaptation } = await transcreateCampaign(context, brief.data.content as never, language, { db, deadline, ...testDeps }, chosen);
  await savePosts(db, campaign, language, oneLook(posts, null));
  await saveNotes(db, campaign, language, adaptation);
}

/** Text typed into each post's graphic, and which of the graphic's own words it replaces. */
async function graphicText(db: ServiceClient, postIds: string[]): Promise<Map<string, TypedText>> {
  const found = new Map<string, TypedText>();
  if (postIds.length === 0) return found;
  const { data, error } = await db.from("designs").select("post_variant_id, scene").in("post_variant_id", postIds);
  if (error) throw new Error(`Could not read designs: ${error.message}`);
  for (const row of data) found.set(row.post_variant_id, typedText(row.scene));
  return found;
}

async function openFlag(
  db: ServiceClient,
  post: PostRow,
  kind: Database["public"]["Enums"]["flag_kind"],
  field: string,
  detail: NonNullable<Json> = {},
) {
  const { error } = await db.from("flags").insert({
    workspace_id: post.workspace_id,
    campaign_id: post.campaign_id,
    post_variant_id: post.id,
    kind,
    field: field.slice(0, 500),
    detail,
  });
  if (error) throw new Error(`Could not save a flag: ${error.message}`);
}

/**
 * Step 3, per post, deterministic only. Afterwards:
 * - every required detail is backed by a fact, visibly supplied in this
 *   post's copy, or flagged; a placeholder in the copy always has an open flag
 *   (a rewrite that brings one back reopens it);
 * - every number, amount, date and link is backed by a fact the post cites,
 *   the campaign form or a value a person supplied, or flagged; so is any
 *   token that names no known detail;
 * - the channel's limits hold, after one automatic shortening, or are flagged.
 * Once every post of every language is checked, the campaign is ready.
 */
export async function checkPost({ db, job }: JobContext) {
  const { post_id, campaign_id } = PostPayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  const post = await db.from("post_variants").select("*").eq("id", post_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!campaign || !post.data) return;
  const row = post.data;
  const context = await savedContext(db, campaign);
  const flags = await db
    .from("flags")
    .select("id, kind, field, status, detail, resolution_value, resolved_at")
    .eq("post_variant_id", row.id)
    .order("created_at", { ascending: false });
  if (flags.error) throw new Error(`Could not read flags: ${flags.error.message}`);
  const now = () => new Date().toISOString();
  // A detail confirmed for the campaign since the post was written (saved
  // with Supply, confirmed in Facts or the form, chosen in a conflict) fills
  // its placeholder first, written for this post's language.
  const written = copyFields(row, (await graphicText(db, [row.id])).get(row.id));
  const filled = await fillConfirmedDetails(db, campaign, row, flags.data, written.map((part) => part.text).join("\n"));
  const copy = filled.length ? copyFields(row, (await graphicText(db, [row.id])).get(row.id)) : written;
  const text = copy.map((part) => part.text).join("\n");
  await labelPost(db, row, text);

  // Values filled from a file's fact before that the fact no longer gives
  // (corrected or rejected since): flagged below as claims nothing backs.
  const stale = filledFromFiles(flags.data, context.facts, row.language).filter(
    (fill) => !fill.backed && !filled.some((now) => now.field === fill.field),
  );

  // Missing details.
  const tokens = placeholdersIn(text);
  const supplied = [
    ...context.supplied.filter((value) => value.language === row.language && !filled.some((fill) => fill.field === value.field)),
    ...filled.map((fill) => ({ ...fill, language: row.language })),
  ];
  const fields = new Set<ChecklistField>([...context.missing, ...tokens]);
  for (const field of fields) {
    const mine = flags.data.filter((flag) => flag.kind === "missing_fact" && flag.field === field);
    const shown = supplied.find((value) => value.field === field && text.includes(value.value));
    // Facts that could give the detail but wait for a person (or were confirmed since), so the flag can say so.
    const why = (context.waiting?.[field] ?? {}) as NonNullable<Json>;
    if (shown && !tokens.includes(field)) {
      // Supplied and visible in the copy: settled.
      const open = mine.filter((flag) => flag.status === "open").map((flag) => flag.id);
      if (open.length) {
        await db.from("flags").update({ status: "resolved", resolution_value: shown.value, resolved_at: now() }).in("id", open);
      }
    } else if (!mine.some((flag) => flag.status === "open")) {
      const latest = mine[0];
      if (latest) {
        await db
          .from("flags")
          .update({ status: "open", resolution_value: null, resolved_by: null, resolved_at: null, detail: why })
          .eq("id", latest.id);
      } else {
        await openFlag(db, row, "missing_fact", field, why);
      }
    } else {
      const open = mine.filter((flag) => flag.status === "open" && JSON.stringify(flag.detail ?? {}) !== JSON.stringify(why));
      if (open.length) await db.from("flags").update({ detail: why }).in("id", open.map((flag) => flag.id));
    }
  }
  // Details a fact now supplies (saved by a person, say), with no placeholder left: settled.
  const settled = flags.data.filter(
    (flag) => flag.kind === "missing_fact" && flag.status === "open" && !fields.has(flag.field as ChecklistField),
  );
  if (settled.length) {
    await db.from("flags").update({ status: "resolved", resolved_at: now() }).in("id", settled.map((flag) => flag.id));
  }

  // Claims: every number, amount, date and link must come from a cited fact,
  // the campaign form, or a value a person supplied; tokens nobody can
  // resolve are flagged too.
  const cited = new Set(((row.claims as PostDraft["claims"]) ?? []).map((claim) => claim.factId).filter(Boolean));
  const unmatched = unmatchedClaims(
    copy.map((part) => ({ ...part, text: withoutPlaceholders(part.text) })),
    {
      facts: context.facts.filter((fact) => cited.has(fact.id)),
      texts: [
        campaign.target_url,
        campaign.key_message,
        campaign.name,
        campaign.objective_details,
        ...supplied.map((value) => value.value),
      ].filter((value): value is string => Boolean(value)),
    },
    // The post's language decides how a numeric date such as 3/4 is read.
    { language: row.language },
  );
  const claims: { text: string; detail: { [key: string]: Json } }[] = [
    ...unmatched.map((claim) => ({ text: claim.text, detail: { kind: claim.kind, part: claim.field } })),
    ...unknownTokens(text).map((token) => ({ text: token, detail: { kind: "token", part: "caption" } })),
  ];
  for (const fill of stale) {
    const part = copy.find((candidate) => candidate.text.includes(fill.value));
    if (!part || claims.some((claim) => claim.text === fill.value)) continue;
    claims.push({ text: fill.value, detail: { kind: "filled", part: part.field } });
  }
  // A link the source checks would block (a lookalike of the business's own
  // site, a hidden user name, an unsafe scheme) is flagged however it got
  // here, even when a fact backs it: approval waits for a person to look.
  const own = ownDomainsFrom([campaign.target_url]);
  for (const part of copy) {
    // An email address is read as a link-like claim too; addressToCheck checks it by its domain, so a
    // lookalike domain is caught and its name@ is not read as a hidden user name.
    const links =
      part.field === "link"
        ? [part.text.trim()].filter(Boolean)
        : extractClaims(part.text)
            .filter((claim) => claim.kind === "url")
            .map((claim) => claim.text);
    for (const link of links) {
      const verdict = checkUrl(addressToCheck(link), own);
      if (verdict.verdict !== "block" || claims.some((claim) => claim.text === link)) continue;
      claims.push({ text: link, detail: { kind: "url", part: part.field, blocked: [...verdict.reasons] } });
    }
  }
  const flagged = new Set(flags.data.filter((flag) => flag.kind === "unverified_claim").map((flag) => flag.field));
  for (const claim of claims) {
    const field = claim.text.slice(0, 500);
    if (flagged.has(field)) continue;
    flagged.add(field);
    await openFlag(db, row, "unverified_claim", field, claim.detail);
  }

  // Details the owner left out: any that slipped into the copy is flagged, and the review has it rewritten.
  // A mention that comes back after its flag was closed (a rewrite took it
  // out, then a person typed it in again) opens that flag again.
  const leftOut = excludedMentions(copy, context.excluded, row.language);
  const excludedFlags = flags.data.filter((flag) => flag.kind === "excluded_detail");
  for (const mention of leftOut) {
    const field = mention.slice(0, 500);
    const mine = excludedFlags.filter((flag) => flag.field === field);
    if (mine.some((flag) => flag.status === "open")) continue;
    const latest = mine[0];
    if (latest) {
      const reopened = await db
        .from("flags")
        .update({ status: "open", resolution_value: null, resolved_by: null, resolved_at: null })
        .eq("id", latest.id);
      if (reopened.error) throw new Error(`Could not open a flag again: ${reopened.error.message}`);
    } else {
      await openFlag(db, row, "excluded_detail", field, { kind: "excluded" });
    }
  }
  const gone = flags.data.filter((flag) => flag.kind === "excluded_detail" && flag.status === "open" && !leftOut.some((mention) => mention.slice(0, 500) === flag.field));
  if (gone.length) await db.from("flags").update({ status: "resolved", resolved_at: now() }).in("id", gone.map((flag) => flag.id));

  // Channel limits: shorten once, automatically; after that, a flag. The
  // rewrite is queued before the post is marked, so a retried step never
  // leaves the post marked busy with nothing queued.
  const issues = checkLimits(draftOf(row), context.limits[row.channel]);
  if (issues.length > 0 && !row.shortened) {
    await enqueue(db, row.workspace_id, "rewrite_post", { post_id: row.id, campaign_id: row.campaign_id, instruction: SHORTEN }, `rewrite_post:${row.id}`);
    await db.from("post_variants").update({ shortened: true, busy: true }).eq("id", row.id);
    return;
  }
  for (const issue of issues) {
    if (!flags.data.some((flag) => flag.kind === "over_limit" && flag.field === issue.part && flag.status === "open")) {
      await openFlag(db, row, "over_limit", issue.part, { length: issue.length, max: issue.max });
    }
  }
  // Limits that now fit close their flags.
  const fitting = ["text", "hashtags", "slides"].filter((part) => !issues.some((issue) => issue.part === part));
  if (fitting.length) {
    await db
      .from("flags")
      .update({ status: "resolved", resolved_at: now() })
      .eq("post_variant_id", row.id)
      .eq("kind", "over_limit")
      .eq("status", "open")
      .in("field", fitting);
  }

  // What approval rules look at: does the post state a price, a discount or a date?
  // Every price and discount in the campaign's sources counts, not only those
  // cleared for writing: a price still waiting for a person is a price all the same.
  const sourceIds = (await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign.id)).data?.map((row) => row.source_id) ?? [];
  const money = sourceIds.length
    ? await db
        .from("facts")
        .select("attribute, value_text, value_number")
        .in("source_id", sourceIds)
        .in("attribute", ["price", "discount"])
        .neq("status", "rejected")
        .limit(500)
    : { data: [], error: null };
  if (money.error) throw new Error(`Could not read the campaign's prices: ${money.error.message}`);
  const signals = detectSignals(
    text,
    {
      cited: context.facts.filter((fact) => cited.has(fact.id)).map((fact) => fact.attribute),
      facts: [
        ...context.facts,
        ...(money.data ?? []).map((fact) => ({ attribute: fact.attribute as FactAttributeName, valueText: fact.value_text, valueNumber: fact.value_number })),
      ],
      formTexts: [campaign.name, campaign.key_message, campaign.objective_details].filter((value): value is string => Boolean(value)),
      supplied,
    },
    // As in the claim check: a Spanish post's 19,99 is one number, not two.
    { language: row.language },
  );
  // A change made while this check ran queued it again: that run stamps the
  // post, so signals read from the old copy never count as current.
  const again = await db.from("jobs").select("rerun").eq("id", job.id).maybeSingle();
  if (again.data?.rerun) return;
  await db.from("post_variants").update({ checked_at: now(), signals }).eq("id", row.id);
  // A post not yet designed has its sentences checked next.
  if (row.review_state === "written") {
    await enqueue(db, row.workspace_id, "check_copy", { post_id: row.id, campaign_id: row.campaign_id }, `check_copy:${row.id}`);
    return;
  }
  await finishCampaign(db, campaign);
}

/**
 * Rewrites one post, to a person's instruction or to fit its channel. The
 * words written for the graphic are written again with it, so the graphic
 * follows the new copy (unless a person typed their own text over it).
 */
export async function rewritePostJob({ db, job, deadline }: JobContext) {
  const { post_id, campaign_id, instruction } = RewritePayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  const post = await db.from("post_variants").select("*").eq("id", post_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!campaign || !post.data) return;
  const row = post.data;
  if (!["draft", "changes_requested"].includes(row.status)) {
    await db.from("post_variants").update({ busy: false }).eq("id", row.id);
    return;
  }
  // Read for this post, so its own illustration counts as one of its photos.
  const context = await savedContext(db, campaign, { post: row.id });
  const rewritten = await rewritePost(
    context,
    draftOf(row),
    instruction === SHORTEN ? SHORTEN_INSTRUCTION : instruction,
    { db, deadline, ...testDeps },
  );
  const next = postRow(campaign, rewritten);
  // The art director owns the template and the photo once it has designed
  // the post, or while the pipeline is still on it: a rewrite (the automatic
  // shortening runs beside the design) only changes the words. Read now, not
  // when the rewrite began, as the design may have been saved meanwhile.
  const designed = await db.from("designs").select("id").eq("post_variant_id", row.id).maybeSingle();
  if (designed.error) throw new Error(`Could not read the design: ${designed.error.message}`);
  const keepDesign = designed.data !== null || !settled(row.review_state);
  const updated = await db
    .from("post_variants")
    .update({
      format: next.format,
      headline: next.headline,
      caption: next.caption,
      cta: next.cta,
      link: next.link,
      hashtags: next.hashtags,
      slides: next.slides,
      claims: next.claims,
      ...(keepDesign ? {} : { template_key: next.template_key, asset_id: next.asset_id }),
      concept: next.concept,
      image_text: next.image_text,
      // The description of the old graphic no longer fits; the next review writes one.
      alt_text: null,
      busy: false,
      waiting_for_model: false,
      error_code: null,
      checked_at: null,
      statements_checked_at: null,
    })
    .eq("id", row.id);
  if (updated.error) throw new Error(`Could not save the rewrite: ${updated.error.message}`);
  // Its own waiting note is gone now, so a campaign that waited only for it is shown as running again.
  await resume(db, campaign, { ...row, waiting_for_model: false });
  // The old copy's claim and limit flags no longer apply; missing details are
  // settled again by the check.
  await db.from("flags").delete().eq("post_variant_id", row.id).eq("status", "open").in("kind", ["unverified_claim", "over_limit"]);
  await enqueue(db, row.workspace_id, "check_post", { post_id: row.id, campaign_id: row.campaign_id }, `check_post:${row.id}`);
  // The model's check of statements runs again for the new copy.
  if (campaign.status === "ready") {
    await enqueue(db, row.workspace_id, "verify_claims", { campaign_id: campaign.id, language: row.language }, `verify_claims:${campaign.id}:${row.language}`);
  }
}

/** Whether the job was queued again while it ran (the post changed): that run decides, not this one. */
async function queuedAgain(db: ServiceClient, jobId: string): Promise<boolean> {
  const again = await db.from("jobs").select("rerun").eq("id", jobId).maybeSingle();
  return Boolean(again.data?.rerun);
}

/** The model's check of sentences is advice: a missing, over-budget or failing model lets the post go on. */
async function sentencesToFlag(
  db: ServiceClient,
  campaign: CampaignRow,
  context: GenerationContext,
  rows: PostRow[],
  deadline: number | undefined,
): Promise<Map<string, Unsupported[]>> {
  if ((await generationsToday(db, campaign.workspace_id, ["verify_claims"])) >= limits.ai.dailyClaimChecks) return new Map();
  try {
    return await unsupportedIn(context, rows, { db, deadline, ...testDeps });
  } catch (error) {
    console.warn(`Sentence check for campaign ${campaign.id} skipped: ${error instanceof Error ? error.message : String(error)}`);
    return new Map();
  }
}

/**
 * Before a post is shown: every sentence is checked against what the business
 * gave. What nothing backs is rewritten by the AI (STATEMENT_ROUNDS times at
 * most, and never a person's own words); what is left is flagged for a person
 * to keep or remove. Then the post waits to be designed, or goes on.
 */
export async function checkCopyJob({ db, job, deadline }: JobContext) {
  const { post_id, campaign_id } = PostPayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  const post = await db.from("post_variants").select("*").eq("id", post_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!campaign || !post.data) return;
  const row = post.data;
  if (row.review_state !== "written") return;
  // Words still being checked or rewritten: that run queues this check again.
  if (!row.checked_at || row.busy) return;

  // Read for this post, so the supplied details and its own photos count.
  const context = await savedContext(db, campaign, { post: row.id });
  const found = (await sentencesToFlag(db, campaign, context, [row], deadline)).get(row.id) ?? [];
  if (await queuedAgain(db, job.id)) return;

  if (found.length && row.statement_rounds < STATEMENT_ROUNDS && (row.status === "draft" || row.status === "changes_requested")) {
    let polished: PostDraft | null = null;
    try {
      polished = await polishPost(context, draftOf(row), rewriteProblems(found), { db, deadline, ...testDeps });
    } catch (error) {
      console.warn(`Rewrite of unsupported sentences in post ${row.id} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (polished) {
      const updated = await db
        .from("post_variants")
        .update({
          format: polished.format,
          headline: polished.headline,
          caption: polished.caption,
          cta: polished.cta,
          link: polished.link,
          hashtags: polished.hashtags,
          slides: (polished.slides ?? []) as NonNullable<Json>,
          claims: polished.claims as NonNullable<Json>,
          concept: (polished.concept ?? row.concept) as NonNullable<Json>,
          image_text: (polished.imageText ?? row.image_text) as NonNullable<Json>,
          alt_text: null,
          checked_at: null,
          statements_checked_at: null,
          statement_rounds: row.statement_rounds + 1,
        })
        .eq("id", row.id)
        .eq("review_state", "written")
        .eq("statement_rounds", row.statement_rounds)
        .eq("busy", false)
        .select("id");
      if (updated.error) throw new Error(`Could not save the rewritten post: ${updated.error.message}`);
      // Changed meanwhile (a person's edit, a release): that change decides what happens next.
      if (!updated.data.length) return;
      // The old copy's flags no longer apply; the checks find what is left in the new.
      await db.from("flags").delete().eq("post_variant_id", row.id).eq("status", "open").in("kind", ["unverified_claim", "over_limit", "excluded_detail"]);
      await enqueue(db, row.workspace_id, "check_post", { post_id: row.id, campaign_id: row.campaign_id }, `check_post:${row.id}`);
      return;
    }
  }

  await replaceStatementFlags(db, row, found);
  const stamped = await db
    .from("post_variants")
    .update({ statements_checked_at: new Date().toISOString() })
    .eq("id", row.id)
    .eq("review_state", "written")
    .not("checked_at", "is", null);
  if (stamped.error) throw new Error(`Could not stamp the sentence check: ${stamped.error.message}`);
  await afterWriting(db, campaign.id, row.id);
}

/**
 * After a person changes a finished post (an edit, a design, a rewrite they
 * asked for): its language's posts' sentences are checked again, and what no
 * fact backs is flagged. Their words are never rewritten here.
 */
export async function verifyClaimsJob({ db, job, deadline }: JobContext) {
  const { campaign_id, language } = LanguagePayload.parse(job.payload);
  const campaign = await loadCampaign(db, job.workspace_id, campaign_id);
  if (!campaign) return;
  const posts = await db.from("post_variants").select("*").eq("campaign_id", campaign.id).eq("language", language);
  if (posts.error) throw new Error(`Could not read posts: ${posts.error.message}`);
  // Posts still in the pipeline are checked there; only shown, open posts here.
  const rows = posts.data.filter((post) => settled(post.review_state) && (post.status === "draft" || post.status === "changes_requested"));
  if (rows.length === 0) return;
  const context: GenerationContext = await savedContext(db, campaign);
  const found = await sentencesToFlag(db, campaign, context, rows, deadline);
  if (await queuedAgain(db, job.id)) return;
  for (const row of rows) await replaceStatementFlags(db, row, found.get(row.id) ?? []);
}
