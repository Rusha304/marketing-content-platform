/**
 * The quick changes a person can ask for once a campaign's posts are ready
 * ("Happy with this look?"). Each one changes every channel and language of
 * the campaign together, since they share one design.
 */
export const LOOK_CHOICES = ["bigger_logo", "another_layout", "shorter", "more_playful"] as const;

export type LookChoice = (typeof LOOK_CHOICES)[number];

/**
 * Whether to ask "Happy with this look?" for a campaign: once its posts are
 * written and designed and nothing is working on them, to someone who can
 * change them, while every post can still be changed (none is in review,
 * approved or further along).
 */
export function offerLookCheck({
  canEdit,
  status,
  working,
  posts,
}: {
  canEdit: boolean;
  status: string;
  working: boolean;
  posts: readonly { status: string; busy: boolean; designed: boolean }[];
}): boolean {
  if (!canEdit || status !== "ready" || working || posts.length === 0) return false;
  return posts.some((post) => post.designed) && posts.every((post) => !post.busy && (post.status === "draft" || post.status === "changes_requested"));
}

/** Where a campaign's "Looks great" is remembered in this browser. */
export const lookSettledKey = (campaign: string) => `aurelle:look-settled:${campaign}`;
