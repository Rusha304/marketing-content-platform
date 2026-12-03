import "server-only";
import {
  DRAFT_CAMPAIGN_INSTRUCTIONS,
  draftPrompt,
  REWRITE_INSTRUCTIONS,
  rewritePrompt,
  TRANSCREATE_INSTRUCTIONS,
  transcreatePrompt,
  VERIFY_CLAIMS_INSTRUCTIONS,
  verifyClaimsPrompt,
} from "@/lib/ai/campaign-prompts";
import { mockDraftCampaign, mockRewrite, mockTranscreate, type DraftInput } from "@/lib/ai/mock-campaign";
import { NOTE_TEMPLATES } from "@/lib/ai/mock-words/notes";
import { runTask, type RouterDeps } from "@/lib/ai/router";
import { CampaignDraft, ClaimCheck, onePostPerChannel, Rewrite, Transcreation, type Adaptation, type PostDraft } from "@/lib/ai/schemas";
import type { GenerationContext } from "@/lib/campaigns/context";
import { sanitizeBrief, sanitizePost } from "@/lib/campaigns/sanitize";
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
export async function draftCampaign(
  context: GenerationContext,
  language: string,
  deps: RouterDeps,
): Promise<Omit<CampaignDraft, "adaptation"> & { adaptation: Adaptation | null }> {
  const prompt = draftPrompt(context, language);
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
 * A language's adaptation notes as stored. Model output is untrusted: a note
 * that states a number (a price, a date) is dropped, since the copy is where
 * facts are checked, and only the offline writer's own template keys are kept.
 */
export function sanitizeAdaptation(adaptation: Adaptation | undefined): Adaptation | null {
  if (!adaptation) return null;
  const notes = adaptation.notes.flatMap((note): Adaptation["notes"] => {
    if (note.template && NOTE_TEMPLATES.has(note.template)) return [{ aspect: note.aspect, template: note.template }];
    if (note.note && extractClaims(note.note).length === 0) return [{ aspect: note.aspect, note: note.note }];
    return [];
  });
  return { formality: adaptation.formality, notes: notes.slice(0, 6) };
}

/** One post per channel written natively in another language, from the brief and the facts. */
export async function transcreateCampaign(
  context: GenerationContext,
  brief: CampaignDraft["brief"],
  language: string,
  deps: RouterDeps,
): Promise<{ posts: PostDraft[]; adaptation: Adaptation | null }> {
  const prompt = transcreatePrompt(context, brief, language);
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
  return sanitizePost(result.post, context, post.language);
}

/** Statements the facts do not support, by post index. Every statement is checked, cited or not. */
export async function checkStatements(
  workspaceId: string,
  posts: { index: number; text: string }[],
  facts: string[],
  deps: RouterDeps,
): Promise<{ post: number; statement: string; reason: string }[]> {
  if (posts.length === 0) return [];
  const result = await runTask(
    {
      task: "verify_claims",
      workspaceId,
      schema: ClaimCheck,
      instructions: VERIFY_CLAIMS_INSTRUCTIONS,
      messages: [{ role: "user", content: verifyClaimsPrompt(posts, facts) }],
      media: "none",
      cacheInput: { posts, facts },
      // Offline, nothing is found unsupported.
      mock: () => ({ results: [] }),
    },
    deps,
  );
  const indexes = new Set(posts.map((post) => post.index));
  return result.results.filter((item) => indexes.has(item.post));
}
