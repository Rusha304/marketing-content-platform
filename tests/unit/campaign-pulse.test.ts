import { describe, expect, it } from "vitest";
import { pulseSignature, type PulsePost } from "@/lib/campaigns/pulse";

const post = (id: string, over: Partial<PulsePost> = {}): PulsePost => ({
  id,
  review_state: "reviewing",
  busy: false,
  checked_at: null,
  review_round: 0,
  ...over,
});

describe("pulseSignature", () => {
  it("is the same for the same state, whatever order the posts come in", () => {
    const campaign = { status: "generating", stage: "reviewing" };
    expect(pulseSignature(campaign, [post("a"), post("b")])).toBe(pulseSignature(campaign, [post("b"), post("a")]));
  });

  it("moves when a post passes and the campaign is ready", () => {
    const before = pulseSignature({ status: "generating", stage: "reviewing" }, [post("a")]);
    const after = pulseSignature({ status: "ready", stage: "ready" }, [post("a", { review_state: "passed", checked_at: "2026-12-08T10:00:05Z" })]);
    expect(after).not.toBe(before);
  });

  it("moves when only a post's busy flag or review round changes", () => {
    const campaign = { status: "generating", stage: "designing" };
    const base = pulseSignature(campaign, [post("a")]);
    expect(pulseSignature(campaign, [post("a", { busy: true })])).not.toBe(base);
    expect(pulseSignature(campaign, [post("a", { review_round: 1 })])).not.toBe(base);
  });

  it("treats a campaign without a stage like an empty one", () => {
    expect(pulseSignature({ status: "ready", stage: null }, [])).toBe(pulseSignature({ status: "ready", stage: "" }, []));
  });
});
