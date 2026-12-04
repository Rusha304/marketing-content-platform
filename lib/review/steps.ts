/**
 * Which review steps a person is offered on a post, and why Approve may be
 * held back. The post's page and the Review page both read this, so the two
 * never disagree. The database decides in the end (transition_post); this only
 * chooses the buttons. `approval` comes from the approval_requirements RPC.
 */

export type PostStatus = "draft" | "in_review" | "changes_requested" | "approved" | "scheduled" | "publishing" | "published" | "failed";
export type MemberRole = "owner" | "editor" | "reviewer";

export interface StepInput {
  status: PostStatus;
  viewer: { id: string; role: MemberRole };
  submittedBy: string | null;
  /** Active members; a workspace of one approves its own posts directly. */
  memberCount: number;
  checked: boolean;
  busy: boolean;
  openFlags: number;
  approval: { roles: MemberRole[]; eligible: boolean };
}

export interface ReviewSteps {
  solo: boolean;
  editsCopy: boolean;
  reviews: boolean;
  ownSubmission: boolean;
  canSubmit: boolean;
  canApprove: boolean;
  /** Why Approve is offered but cannot be pressed yet. */
  approveBlockedBy: "notChecked" | "busy" | "openFlags" | null;
  /** A reviewer an approval rule keeps out: the button stays, disabled, with the reason. */
  ruleBlocks: boolean;
  ownersOnly: boolean;
  canRequestChanges: boolean;
  canTakeBack: boolean;
  canReopen: boolean;
}

export function reviewSteps({ status, viewer, submittedBy, memberCount, checked, busy, openFlags, approval }: StepInput): ReviewSteps {
  const solo = memberCount === 1;
  const editsCopy = viewer.role === "owner" || viewer.role === "editor";
  const reviews = viewer.role === "owner" || viewer.role === "reviewer";
  return {
    solo,
    editsCopy,
    reviews,
    ownSubmission: !solo && submittedBy === viewer.id,
    canSubmit: editsCopy && !solo && (status === "draft" || status === "changes_requested"),
    canApprove: solo ? viewer.role === "owner" && ["draft", "in_review", "changes_requested"].includes(status) : status === "in_review" && approval.eligible,
    approveBlockedBy: !checked ? "notChecked" : busy ? "busy" : openFlags > 0 ? "openFlags" : null,
    ruleBlocks: !solo && viewer.role === "reviewer" && status === "in_review" && !approval.roles.includes("reviewer"),
    ownersOnly: !approval.roles.includes("reviewer"),
    canRequestChanges: !solo && reviews && status === "in_review",
    canTakeBack: !solo && editsCopy && status === "in_review",
    canReopen: editsCopy && ["approved", "scheduled", "failed"].includes(status),
  };
}
