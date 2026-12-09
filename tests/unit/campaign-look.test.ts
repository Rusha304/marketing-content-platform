import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOOK_CHOICES, lookSettledKey, offerLookCheck } from "@/lib/campaigns/look";

// The action's surroundings: a signed-in person, a database whose answer each
// test sets, and the runner and cache it pokes afterwards.
const rpc = vi.fn();
const kick = vi.fn();
const revalidate = vi.fn();
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "user-1" }) }));
vi.mock("@/lib/db/server", () => ({
  // rpc is read off the client, as supabase-js needs its `this`.
  createClient: async () => ({
    rpc(this: unknown, ...args: unknown[]) {
      return rpc(this, ...args);
    },
  }),
}));
vi.mock("@/lib/jobs/kick", () => ({ kickJobRunner: () => kick() }));
vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidate(...args) }));

const { adjustCampaignLook } = await import("@/lib/campaigns/look-actions");

const workspace = "3f1c2a7e-1b2c-4d5e-8f90-123456789abc";
const campaign = "6b0e7c1d-2a3b-4c5d-8e9f-0a1b2c3d4e5f";

function form(choice: string, overrides: Record<string, string> = {}) {
  const data = new FormData();
  data.set("workspace", workspace);
  data.set("campaign", campaign);
  data.set("choice", choice);
  for (const [key, value] of Object.entries(overrides)) data.set(key, value);
  return data;
}

describe("adjustCampaignLook", () => {
  beforeEach(() => {
    rpc.mockReset();
    kick.mockReset();
    revalidate.mockReset();
  });

  it.each(LOOK_CHOICES)("asks the database to change every channel's look: %s", async (choice) => {
    rpc.mockResolvedValue({ data: null, error: null });
    const result = await adjustCampaignLook({}, form(choice));
    expect(result).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    const [self, fn, args] = rpc.mock.calls[0]!;
    expect(self).toBeTypeOf("object");
    expect(fn).toBe("adjust_campaign_look");
    expect(args).toEqual({ campaign, choice });
    expect(kick).toHaveBeenCalledTimes(1);
    expect(revalidate).toHaveBeenCalledWith(`/${workspace}/campaigns/${campaign}`, "layout");
  });

  it("never sends a choice it does not know, or a malformed campaign", async () => {
    expect(await adjustCampaignLook({}, form("bigger_everything"))).toEqual({ error: "invalid" });
    expect(await adjustCampaignLook({}, form("shorter", { campaign: "not-a-uuid" }))).toEqual({ error: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
    expect(kick).not.toHaveBeenCalled();
  });

  it.each([
    [{ message: "not_allowed", code: "42501" }, "notAllowed"],
    [{ message: "permission denied", code: "42501" }, "notAllowed"],
    [{ message: "invalid_choice", code: "22023" }, "invalidChoice"],
    [{ message: "campaign_busy", code: "55000" }, "busy"],
    [{ message: "rate_limited", code: "P0001" }, "rateLimited"],
    // The function missing (not deployed yet) or anything else: a plain "something went wrong".
    [{ message: "Could not find the function public.adjust_campaign_look", code: "PGRST202" }, "unexpected"],
  ])("maps %o to a friendly error", async (error, expected) => {
    rpc.mockResolvedValue({ data: null, error });
    expect(await adjustCampaignLook({}, form("another_layout"))).toEqual({ error: expected });
    expect(kick).not.toHaveBeenCalled();
    expect(revalidate).not.toHaveBeenCalled();
  });
});

describe("offerLookCheck", () => {
  const designed = { status: "draft", busy: false, designed: true };
  const ready = { canEdit: true, status: "ready", working: false, posts: [designed, { ...designed, status: "changes_requested" }] };

  it("asks once the campaign is ready and its designed posts can still change", () => {
    expect(offerLookCheck(ready)).toBe(true);
  });

  it("does not ask a reviewer, a campaign still working, or one with nothing designed", () => {
    expect(offerLookCheck({ ...ready, canEdit: false })).toBe(false);
    expect(offerLookCheck({ ...ready, status: "generating" })).toBe(false);
    expect(offerLookCheck({ ...ready, working: true })).toBe(false);
    expect(offerLookCheck({ ...ready, posts: [] })).toBe(false);
    expect(offerLookCheck({ ...ready, posts: [{ ...designed, designed: false }] })).toBe(false);
  });

  it("does not ask once a post is busy, in review or further along", () => {
    for (const status of ["in_review", "approved", "scheduled", "published"]) {
      expect(offerLookCheck({ ...ready, posts: [designed, { ...designed, status }] })).toBe(false);
    }
    expect(offerLookCheck({ ...ready, posts: [designed, { ...designed, busy: true }] })).toBe(false);
  });
});

describe("look choices", () => {
  it("knows the four quick changes and nothing else", () => {
    expect(LOOK_CHOICES).toEqual(["bigger_logo", "another_layout", "shorter", "more_playful"]);
  });

  it("remembers 'Looks great' per campaign", () => {
    expect(lookSettledKey(campaign)).not.toBe(lookSettledKey(workspace));
    expect(lookSettledKey(campaign)).toContain(campaign);
  });
});
