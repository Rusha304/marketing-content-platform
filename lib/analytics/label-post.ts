import { classifyText } from "@/lib/analytics/classify";
import type { ServiceClient } from "@/lib/db/service";

/**
 * Labels an app post with the deterministic classifier while it is checked.
 * Only posts whose type is unset or came from the classifier are written: a
 * type the campaign asked for or a person chose is never replaced. The
 * condition is part of the update, so a person's choice made meanwhile wins.
 */
export async function labelPost(db: ServiceClient, post: { id: string; workspace_id: string; language: string }, text: string) {
  const result = classifyText(text, post.language);
  // The classifier's own reading is always kept: approval rules read it, so a
  // label someone chose cannot take a post out of a rule.
  const reading = await db.from("post_variants").update({ classified_type: result.type }).eq("id", post.id).eq("workspace_id", post.workspace_id);
  if (reading.error) throw new Error(`Could not record the classifier's reading: ${reading.error.message}`);
  const { error } = await db
    .from("post_variants")
    .update({ content_type: result.type, content_type_source: "classifier", content_type_confidence: result.confidence })
    .eq("id", post.id)
    .eq("workspace_id", post.workspace_id)
    .or("content_type_source.is.null,content_type_source.eq.classifier");
  if (error) throw new Error(`Could not label the post: ${error.message}`);
}
