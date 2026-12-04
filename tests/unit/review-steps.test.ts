import { describe, expect, it } from "vitest";
import { reviewSteps, type StepInput } from "@/lib/review/steps";

const base: StepInput = {
  status: "in_review",
  viewer: { id: "reviewer", role: "reviewer" },
  submittedBy: "editor",
  memberCount: 3,
  checked: true,
  busy: false,
  openFlags: 0,
  approval: { roles: ["owner", "reviewer"], eligible: true },
};

describe("reviewSteps", () => {
  it("lets an eligible reviewer approve or send back a post in review", () => {
    const steps = reviewSteps(base);
    expect(steps.canApprove).toBe(true);
    expect(steps.approveBlockedBy).toBeNull();
    expect(steps.canRequestChanges).toBe(true);
    expect(steps.canTakeBack).toBe(false);
  });

  it("follows the database on who may approve, so a submitter is not offered it", () => {
    const steps = reviewSteps({ ...base, viewer: { id: "owner", role: "owner" }, submittedBy: "owner", approval: { roles: ["owner", "reviewer"], eligible: false } });
    expect(steps.ownSubmission).toBe(true);
    expect(steps.canApprove).toBe(false);
    expect(steps.canTakeBack).toBe(true);
  });

  it("keeps Approve visible but blocked for a reviewer a rule leaves out", () => {
    const steps = reviewSteps({ ...base, approval: { roles: ["owner"], eligible: false } });
    expect(steps.canApprove).toBe(false);
    expect(steps.ruleBlocks).toBe(true);
    expect(steps.ownersOnly).toBe(true);
  });

  it("names what holds approval back, in order", () => {
    expect(reviewSteps({ ...base, checked: false, busy: true, openFlags: 2 }).approveBlockedBy).toBe("notChecked");
    expect(reviewSteps({ ...base, busy: true, openFlags: 2 }).approveBlockedBy).toBe("busy");
    expect(reviewSteps({ ...base, openFlags: 2 }).approveBlockedBy).toBe("openFlags");
  });

  it("never offers an editor approval", () => {
    const steps = reviewSteps({ ...base, viewer: { id: "editor", role: "editor" }, approval: { roles: ["owner", "reviewer"], eligible: false } });
    expect(steps.canApprove).toBe(false);
    expect(steps.canRequestChanges).toBe(false);
    expect(steps.canTakeBack).toBe(true);
  });

  it("lets a workspace's only owner approve a draft directly", () => {
    const steps = reviewSteps({ ...base, status: "draft", memberCount: 1, viewer: { id: "owner", role: "owner" }, submittedBy: null, approval: { roles: [], eligible: false } });
    expect(steps.solo).toBe(true);
    expect(steps.canApprove).toBe(true);
    expect(steps.canSubmit).toBe(false);
  });
});
