/**
 * A small fingerprint of where a campaign's pipeline stands. The campaign
 * page renders with one and the open page asks for a fresh one every second
 * or so; when they differ the page re-reads itself. Both come from here, so a
 * page that is up to date always matches.
 */

export interface PulseCampaign {
  status: string;
  stage: string | null;
}

export interface PulsePost {
  id: string;
  review_state: string;
  busy: boolean;
  checked_at: string | null;
  /** Whether its sentences were checked: a written post is shown once they are. */
  statements_checked_at?: string | null;
  /** The review round: a post back from polishing has new words to show. */
  review_round?: number;
}

/**
 * Only what the page shows counts: a post's stage, whether it is being
 * rewritten or checked, and its review round. Row stamps change on every
 * claim and check, and would have the page re-read itself far more often
 * than anything on it changes.
 */
export function pulseSignature(campaign: PulseCampaign, posts: readonly PulsePost[]): string {
  const parts = posts
    .map(
      (post) =>
        `${post.id}:${post.review_state}:${post.busy ? 1 : 0}:${post.checked_at ? 1 : 0}:${post.review_round ?? 0}` +
        (post.review_state === "written" ? `:${post.statements_checked_at ? 1 : 0}` : ""),
    )
    .sort();
  return [campaign.status, campaign.stage ?? "", ...parts].join("|");
}
