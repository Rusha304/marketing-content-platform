import { checkStatements } from "@/lib/ai/campaign";
import type { RouterDeps } from "@/lib/ai/router";
import type { GenerationContext } from "@/lib/campaigns/context";
import type { ServiceClient } from "@/lib/db/service";
import type { Database } from "@/lib/db/types";
import type { ChecklistField } from "@/lib/facts/placeholders";
import { normalise, postSentences, type Sentence } from "@/lib/facts/statements";
import { draftOf } from "@/lib/jobs/handlers/pipeline";

/**
 * The check of what a post's sentences state against everything the business
 * gave (lib/ai/campaign.ts checkStatements), as the jobs use it: before a post
 * is shown (check_copy, which has the AI rewrite what is unsupported) and
 * after a person edits a finished one (verify_claims, which only flags).
 */

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

export interface Unsupported {
  sentence: Sentence;
  reason: string;
}

/** Automatic rewrites of unsupported sentences before a post is shown; after them, what is left waits for a person. */
export const STATEMENT_ROUNDS = 2;

/** The details a person supplied in this language, by field, to fill the posts' placeholders with. */
export function suppliedFor(context: GenerationContext, language: string): Partial<Record<ChecklistField, string>> {
  return Object.fromEntries(context.supplied.filter((value) => value.language === language).map((value) => [value.field, value.value]));
}

/** The unsupported sentences of each post, by post id; one model call for all of them. */
export async function unsupportedIn(context: GenerationContext, rows: PostRow[], deps: RouterDeps): Promise<Map<string, Unsupported[]>> {
  const posts = rows.map((row, index) => ({
    index,
    language: row.language,
    sentences: postSentences(draftOf(row), row.language, suppliedFor(context, row.language)),
  }));
  const found = await checkStatements(context, posts, deps);
  const byPost = new Map<string, Unsupported[]>();
  for (const item of found) {
    const row = rows[item.post];
    if (!row) continue;
    byPost.set(row.id, [...(byPost.get(row.id) ?? []), { sentence: item.sentence, reason: item.reason }]);
  }
  return byPost;
}

/** What the writer is asked to fix, one line per sentence. */
export function rewriteProblems(found: Unsupported[]): string[] {
  return found.map(
    ({ sentence, reason }) =>
      `facts: The sentence "${sentence.shown}" states something no fact, excerpt or detail of the campaign gives${reason ? ` (${reason.replace(/\.$/, "")})` : ""}. Fix: take it out, or say only what the facts say.`,
  );
}

/**
 * Replaces a post's open sentence flags with this check's. A sentence a
 * person kept (its flag closed) is not flagged again while it reads the same.
 */
export async function replaceStatementFlags(db: ServiceClient, row: PostRow, found: Unsupported[]) {
  const existing = await db
    .from("flags")
    .select("id, field, status, detail")
    .eq("post_variant_id", row.id)
    .eq("kind", "unverified_claim");
  if (existing.error) throw new Error(`Could not read the post's flags: ${existing.error.message}`);
  const statements = existing.data.filter((flag) => (flag.detail as { kind?: unknown } | null)?.kind === "statement");
  const open = statements.filter((flag) => flag.status === "open").map((flag) => flag.id);
  if (open.length) {
    const removed = await db.from("flags").delete().in("id", open);
    if (removed.error) throw new Error(`Could not clear old sentence flags: ${removed.error.message}`);
  }
  const kept = new Set(statements.filter((flag) => flag.status !== "open").map((flag) => normalise(flag.field)));
  const rows = found
    .filter(({ sentence }) => !kept.has(normalise(sentence.text.slice(0, 500))))
    .map(({ sentence, reason }) => ({
      workspace_id: row.workspace_id,
      campaign_id: row.campaign_id,
      post_variant_id: row.id,
      kind: "unverified_claim" as const,
      field: sentence.text.slice(0, 500),
      detail: { kind: "statement", part: sentence.part, reason },
    }));
  if (rows.length) {
    const inserted = await db.from("flags").insert(rows);
    if (inserted.error) throw new Error(`Could not save sentence flags: ${inserted.error.message}`);
  }
}
