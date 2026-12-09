import "server-only";
import {
  DRAFT_CAMPAIGN_INSTRUCTIONS,
  draftPrompt,
  POLISH_INSTRUCTIONS,
  polishPrompt,
  REWRITE_INSTRUCTIONS,
  rewritePrompt,
  TRANSCREATE_INSTRUCTIONS,
  transcreatePrompt,
  VERIFY_CLAIMS_INSTRUCTIONS,
  verifyClaimsPrompt,
  OPTIONS_INSTRUCTIONS,
  optionsPrompt,
} from "@/lib/ai/campaign-prompts";
import { mockDraftCampaign, mockRewrite, mockTranscreate, type DraftInput } from "@/lib/ai/mock-campaign";
import { NOTE_TEMPLATES } from "@/lib/ai/mock-words/notes";
import { runTask, type RouterDeps } from "@/lib/ai/router";
import {
  CampaignDraft,
  ClaimCheck,
  IMAGE_TEXT_LIMITS,
  onePostPerChannel,
  Polish,
  Rewrite,
  Transcreation,
  type Adaptation,
  type PostDraft,
  CampaignOptions,
  type CampaignOption,
} from "@/lib/ai/schemas";
import type { GenerationContext } from "@/lib/campaigns/context";
import { leftOut, sanitizeBrief, sanitizePost } from "@/lib/campaigns/sanitize";
import { onlyNames, restsOn, type Sentence } from "@/lib/facts/statements";
import { extractClaims } from "@/lib/facts/verify";

function mockInput(context: GenerationContext, language: string): DraftInput {
  return {
    campaign: context.campaign,
    language,
    facts: context.facts,
    missing: context.missing,
    assets: context.assets,
    sourceIds: [...new Set(context.facts.map((fact) => fact.sourceId).filter((id): id is string => id !== null))],
    limits: context.limits,
  };
}

/** The brief and one post per channel, in the campaign's first language. */
/**
 * Options for the campaign's one post, for a person to pick from. Offline,
 * the offline writer's posts for the campaign's channels stand in, each a
 * different shape of the same material.
 */
export async function campaignOptions(context: GenerationContext, language: string, deps: RouterDeps): Promise<CampaignOption[]> {
  const prompt = optionsPrompt(context, language);
  const result = await runTask(
    {
      task: "campaign_options",
      workspaceId: context.campaign.workspaceId,
      schema: CampaignOptions,
      instructions: OPTIONS_INSTRUCTIONS,
      messages: [{ role: "user", content: prompt }],
      media: "none",
      cacheInput: { prompt },
      mock: () => ({
        options: mockDraftCampaign(mockInput(context, language))
          .posts.slice(0, 3)
          .map((post, index) => ({
            angle: post.concept?.shape ?? post.concept?.angle ?? `Option ${index + 1}`,
            headline: post.headline,
            caption: post.caption,
            imageText: post.imageText ?? { headline: post.headline, subline: "", cta: post.cta, badge: null },
            claims: post.claims,
          })),
      }),
    },
    deps,
  );
  // Each option is checked as a post is: left-out details, citations, words for the graphic.
  const channel = context.campaign.channels[0]!;
  return result.options.map((option) => {
    const post = sanitizePost(
      {
        channel,
        language,
        format: "single",
        headline: option.headline,
        caption: option.caption,
        cta: option.imageText.cta,
        link: null,
        hashtags: [],
        claims: option.claims,
        templateKey: "announcement",
        assetId: null,
        imageText: option.imageText,
      },
      context,
      language,
    );
    return {
      angle: option.angle,
      headline: post.headline,
      caption: post.caption,
      imageText: post.imageText ?? option.imageText,
      claims: post.claims,
    };
  });
}

export async function draftCampaign(
  context: GenerationContext,
  language: string,
  deps: RouterDeps,
  chosen?: CampaignOption | null,
): Promise<Omit<CampaignDraft, "adaptation"> & { adaptation: Adaptation | null }> {
  const prompt = draftPrompt(context, language, chosen);
  const draft = await runTask(
    {
      task: "draft_campaign",
      workspaceId: context.campaign.workspaceId,
      schema: onePostPerChannel(CampaignDraft, context.campaign.channels),
      instructions: DRAFT_CAMPAIGN_INSTRUCTIONS,
      messages: [{ role: "user", content: prompt }],
      media: "none",
      cacheInput: { prompt },
      mock: () => mockDraftCampaign(mockInput(context, language)),
    },
    deps,
  );
  return {
    ...draft,
    brief: sanitizeBrief(draft.brief, context),
    posts: draft.posts.map((post) => sanitizePost(post, context, language)),
    adaptation: sanitizeAdaptation(draft.adaptation),
  };
}

/**
 * The most the stored notes may take, in UTF-8 bytes. The table refuses more
 * than 4096 bytes of notes as jsonb text, which puts a space after every
 * colon and comma, a few bytes a note more than JSON.stringify; this leaves
 * room for that and some to spare.
 */
const NOTES_BUDGET = 3800;
const notesBytes = (notes: Adaptation["notes"]) => Buffer.byteLength(JSON.stringify(notes), "utf8") + 4 * notes.length;

/**
 * A language's adaptation notes as stored. Model output is untrusted: a note
 * that states a number (a price, a date) is dropped, since the copy is where
 * facts are checked, and only the offline writer's own template keys are kept.
 * The schema counts characters, but Korean, Japanese, Chinese and Hindi take
 * three bytes each, so six long notes in those can be too big for the table:
 * notes are dropped from the end until the rest fit.
 */
export function sanitizeAdaptation(adaptation: Adaptation | undefined): Adaptation | null {
  if (!adaptation) return null;
  const notes = adaptation.notes
    .flatMap((note): Adaptation["notes"] => {
      if (note.template && NOTE_TEMPLATES.has(note.template)) return [{ aspect: note.aspect, template: note.template }];
      if (note.note && extractClaims(note.note).length === 0) return [{ aspect: note.aspect, note: note.note }];
      return [];
    })
    .slice(0, 6);
  while (notes.length > 0 && notesBytes(notes) > NOTES_BUDGET) notes.pop();
  return { formality: adaptation.formality, notes };
}

/** One post per channel written natively in another language, from the brief and the facts. */
export async function transcreateCampaign(
  context: GenerationContext,
  brief: CampaignDraft["brief"],
  language: string,
  deps: RouterDeps,
  chosen?: CampaignOption | null,
): Promise<{ posts: PostDraft[]; adaptation: Adaptation | null }> {
  const prompt = transcreatePrompt(context, brief, language, chosen);
  const result = await runTask(
    {
      task: "transcreate",
      workspaceId: context.campaign.workspaceId,
      schema: onePostPerChannel(Transcreation, context.campaign.channels),
      instructions: TRANSCREATE_INSTRUCTIONS,
      messages: [{ role: "user", content: prompt }],
      media: "none",
      cacheInput: { prompt },
      mock: () => mockTranscreate({ ...mockInput(context, language), brief }),
    },
    deps,
  );
  return { posts: result.posts.map((post) => sanitizePost(post, context, language)), adaptation: sanitizeAdaptation(result.adaptation) };
}

/** One post written again to an instruction. Never answered from the cache: asking again should give a new version. */
export async function rewritePost(
  context: GenerationContext,
  post: PostDraft,
  instruction: string,
  deps: RouterDeps,
): Promise<PostDraft> {
  const result = await runTask(
    {
      task: "rewrite_post",
      workspaceId: context.campaign.workspaceId,
      schema: Rewrite.superRefine((value, ctx) => {
        if (value.post.channel !== post.channel) {
          ctx.addIssue({ code: "custom", message: `The post must stay a ${post.channel} post.`, path: ["post", "channel"] });
        }
      }),
      instructions: REWRITE_INSTRUCTIONS,
      messages: [{ role: "user", content: rewritePrompt(context, post, instruction) }],
      media: "none",
      cacheInput: null,
      // Details a person supplied in this language are not asked for again.
      mock: () =>
        mockRewrite({
          ...mockInput(context, post.language),
          missing: context.missing.filter(
            (field) => !context.supplied.some((value) => value.field === field && value.language === post.language),
          ),
          post,
          instruction,
        }),
    },
    deps,
  );
  return sanitizePost({ ...result.post, concept: result.post.concept ?? post.concept }, context, post.language);
}

/** The first two or three words, for a button label the offline polish shortens. */
function shortLabel(text: string): string {
  const words = text.trim().split(/\s+/u);
  const kept = words.slice(0, words.length > 3 ? 2 : 3).join(" ");
  return Array.from(kept).slice(0, IMAGE_TEXT_LIMITS.cta).join("").trim();
}

/**
 * One post polished to a reviewer's notes. Never answered from the cache:
 * the same notes after a failed polish should give another try.
 */
export async function polishPost(
  context: GenerationContext,
  post: PostDraft,
  problems: string[],
  deps: RouterDeps,
): Promise<PostDraft> {
  const result = await runTask(
    {
      task: "polish_post",
      workspaceId: context.campaign.workspaceId,
      schema: Polish.superRefine((value, ctx) => {
        if (value.post.channel !== post.channel) {
          ctx.addIssue({ code: "custom", message: `The post must stay a ${post.channel} post.`, path: ["post", "channel"] });
        }
      }),
      instructions: POLISH_INSTRUCTIONS,
      messages: [{ role: "user", content: polishPrompt(context, post, problems) }],
      media: "none",
      cacheInput: null,
      // Offline: the post written again from its cited facts, with a short button.
      mock: () => {
        const rewritten = mockRewrite({
          ...mockInput(context, post.language),
          missing: context.missing.filter(
            (field) => !context.supplied.some((value) => value.field === field && value.language === post.language),
          ),
          post,
          instruction: "short",
        }).post;
        const imageText = rewritten.imageText ?? post.imageText;
        return {
          post: {
            ...rewritten,
            concept: post.concept,
            imageText: imageText ? { ...imageText, cta: shortLabel(imageText.cta) } : undefined,
          },
        };
      },
    },
    deps,
  );
  return sanitizePost({ ...result.post, concept: result.post.concept ?? post.concept }, context, post.language);
}

/** Offline, a sentence with one of these words is taken as unsupported, so the rewrite loop can be tested. */
const MOCK_UNSUPPORTED = /\b(?:guaranteed?|award-winning|world-famous)\b/i;

/**
 * Sentences that state a detail nothing the business gave supports, per post.
 * The model reads every sentence against the form, the facts, the excerpts
 * and what a person supplied; the app then drops what it can see is fine
 * anyway: a sentence of names alone, or one whose words a fact, excerpt or
 * the form already says. Unknown ids are ignored.
 */
export async function checkStatements(
  context: GenerationContext,
  posts: { index: number; language: string; sentences: Sentence[] }[],
  deps: RouterDeps,
): Promise<{ post: number; sentence: Sentence; reason: string }[]> {
  const asked = posts.filter((post) => post.sentences.length > 0);
  if (asked.length === 0) return [];
  const result = await runTask(
    {
      task: "verify_claims",
      workspaceId: context.campaign.workspaceId,
      schema: ClaimCheck,
      instructions: VERIFY_CLAIMS_INSTRUCTIONS,
      messages: [{ role: "user", content: verifyClaimsPrompt(context, asked) }],
      media: "none",
      // Everything the verdict rests on, so a verdict from other grounding is never reused.
      cacheInput: {
        posts: asked.map((post) => ({ index: post.index, language: post.language, sentences: post.sentences.map(({ id, shown }) => ({ id, shown })) })),
        facts: context.facts.map((fact) => [fact.id, fact.subject, fact.attribute, fact.valueText]),
        chunks: context.chunks.map((chunk) => chunk.id),
        form: [context.campaign.name, context.campaign.keyMessage, context.campaign.objectiveDetails, context.campaign.targetUrl],
        supplied: context.supplied,
        excluded: [context.campaign.excludedFactIds, context.campaign.excludedAttributes],
      },
      mock: () => ({
        results: asked.flatMap((post) =>
          post.sentences.filter((sentence) => MOCK_UNSUPPORTED.test(sentence.shown)).map((sentence) => ({ id: `${post.index}:${sentence.id}`, reason: "No fact says this." })),
        ),
      }),
    },
    deps,
  );
  const left = leftOut(context.excluded, context.campaign.languages);
  const grounds = [
    ...context.facts.filter((fact) => !left.states(fact)).map((fact) => `${fact.subject} ${fact.valueText}`),
    ...context.chunks.map((chunk) => left.hide(chunk.content)),
    ...[context.campaign.keyMessage, context.campaign.objectiveDetails, context.campaign.name].filter((text): text is string => Boolean(text)).map(left.hide),
    ...context.supplied.map((value) => value.value),
  ];
  const names = [context.campaign.name, ...context.facts.map((fact) => fact.subject)];
  const byId = new Map<string, { post: number; sentence: Sentence }>(
    asked.flatMap((post) => post.sentences.map((sentence): [string, { post: number; sentence: Sentence }] => [`${post.index}:${sentence.id}`, { post: post.index, sentence }])),
  );
  const found: { post: number; sentence: Sentence; reason: string }[] = [];
  const seen = new Set<string>();
  for (const item of result.results) {
    // The model may answer with the sentence id alone when there is one post.
    const hit = byId.get(item.id) ?? (asked.length === 1 ? byId.get(`${asked[0]!.index}:${item.id}`) : undefined);
    if (!hit || seen.has(`${hit.post}:${hit.sentence.id}`)) continue;
    if (onlyNames(hit.sentence.shown, names) || restsOn(hit.sentence.shown, grounds)) continue;
    seen.add(`${hit.post}:${hit.sentence.id}`);
    found.push({ post: hit.post, sentence: hit.sentence, reason: item.reason.trim().slice(0, 300) });
  }
  return found;
}
