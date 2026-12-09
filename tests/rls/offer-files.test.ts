import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// An old flyer in the Library (its facts state a discount or promotion dates,
// and nobody said it is a business file) is not used by new campaigns unless
// chosen, and can be moved to the campaign it is for.

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer, stranger] = await Promise.all([
    createUser("offer-owner"),
    createUser("offer-editor"),
    createUser("offer-reviewer"),
    createUser("offer-stranger"),
  ]);
});
afterAll(deleteCreatedUsers);

async function team(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

async function source(ws: string, title: string, extra: { pending_campaign?: boolean; created_by?: string } = {}) {
  const { data, error } = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title, status: "ready", ...extra })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function fact(ws: string, sourceId: string, attribute: string, value: string, status: "extracted" | "confirmed" | "rejected" = "extracted") {
  const { error } = await db
    .from("facts")
    .insert({ workspace_id: ws, source_id: sourceId, subject: "Pizza", attribute: attribute as never, value_text: value, status });
  if (error) throw error;
}

const brief = (ws: string, name: string) => ({
  ws,
  campaign_name: name,
  campaign_audience: "Families nearby",
  campaign_objective: "promotion" as const,
  campaign_objective_details: "",
  campaign_languages: ["en"],
  campaign_channels: ["bluesky" as const],
  campaign_action: "learn_more" as const,
  campaign_link: "",
  campaign_message: "",
});

async function sourcesOf(campaign: string) {
  const { data } = await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign);
  return (data ?? []).map((row) => row.source_id).sort();
}

describe("old offer files", { timeout: 60_000 }, () => {
  it("leaves a file that looks like a one-time offer out of a new campaign, unless chosen or kept", async () => {
    const ws = await team("Pizzeria");
    const menu = await source(ws, "Menu");
    await fact(ws, menu, "price", "$18", "confirmed");
    // A rejected discount does not make a file an offer.
    await fact(ws, menu, "discount", "5% off", "rejected");
    const flyer = await source(ws, "old-flyer-10-percent.docx");
    await fact(ws, flyer, "discount", "10% off");
    const dated = await source(ws, "Summer dates");
    await fact(ws, dated, "promo_end_date", "August 31, 2026");

    const fresh = await editor.client.rpc("create_campaign", brief(ws, "Pizza week"));
    expect(fresh.error).toBeNull();
    expect(await sourcesOf(fresh.data!)).toEqual([menu]);

    // Chosen by name, it is used as before.
    const chosen = await editor.client.rpc("create_campaign", { ...brief(ws, "Ten percent"), source_ids: [menu, flyer] });
    expect(chosen.error).toBeNull();
    expect(await sourcesOf(chosen.data!)).toEqual([menu, flyer].sort());

    // "Keep as a business file": every new campaign uses it again.
    expect((await editor.client.rpc("dismiss_offer_hint", { source: flyer })).error).toBeNull();
    const kept = await editor.client.rpc("create_campaign", brief(ws, "After keeping"));
    expect(await sourcesOf(kept.data!)).toEqual([menu, flyer].sort());
  });

  it("moves a Library file to one of the workspace's campaigns, for owners and editors only", async () => {
    const ws = await team("Moving");
    const menu = await source(ws, "Menu");
    const flyer = await source(ws, "old-flyer.docx");
    await fact(ws, flyer, "discount", "10% off");
    const campaign = (await owner.client.rpc("create_campaign", brief(ws, "Pizza week"))).data!;
    const elsewhere = await createWorkspace(stranger, "Elsewhere");
    const theirs = (await stranger.client.rpc("create_campaign", brief(elsewhere, "Theirs"))).data!;
    const theirFile = await source(elsewhere, "Their flyer");

    // A reviewer, or someone from another workspace, may not.
    expect((await reviewer.client.rpc("move_source_to_campaign", { source: flyer, campaign })).error?.message).toBe("not_allowed");
    expect((await stranger.client.rpc("move_source_to_campaign", { source: flyer, campaign })).error?.message).toBe("not_allowed");
    // Nor into another workspace's campaign, nor another workspace's file into this one's.
    expect((await editor.client.rpc("move_source_to_campaign", { source: flyer, campaign: theirs })).error?.message).toBe("invalid_campaign");
    expect((await editor.client.rpc("move_source_to_campaign", { source: theirFile, campaign })).error?.message).toBe("not_allowed");
    expect((await stranger.client.rpc("move_source_to_campaign", { source: theirFile, campaign })).error?.message).toBe("invalid_campaign");

    await db.from("jobs").delete().eq("workspace_id", ws).eq("type", "crosscheck_facts");
    const moved = await editor.client.rpc("move_source_to_campaign", { source: flyer, campaign });
    expect(moved.error).toBeNull();
    expect((await db.from("sources").select("campaign_id, business").eq("id", flyer).single()).data).toEqual({ campaign_id: campaign, business: false });
    expect(await sourcesOf(campaign)).toEqual([menu, flyer].sort());
    const checks = await db.from("jobs").select("id").eq("workspace_id", ws).eq("type", "crosscheck_facts").eq("status", "queued");
    expect(checks.data).toHaveLength(1);

    // It left the Library and the Facts page (business files only).
    const library = await editor.client.from("sources").select("id").eq("workspace_id", ws).eq("business", true);
    expect(library.data!.map((row) => row.id)).toEqual([menu]);
    const facts = await editor.client
      .from("facts")
      .select("id, sources!facts_source_id_fkey!inner(business)")
      .eq("workspace_id", ws)
      .eq("sources.business", true);
    expect(facts.data).toEqual([]);
    // And no new campaign uses it.
    const next = await editor.client.rpc("create_campaign", brief(ws, "Next"));
    expect(await sourcesOf(next.data!)).toEqual([menu]);

    // Only business files move: not a campaign's own file, nor one waiting for its campaign.
    expect((await editor.client.rpc("move_source_to_campaign", { source: flyer, campaign: next.data! })).error?.message).toBe("not_business");
    const waiting = await source(ws, "waiting.pdf", { pending_campaign: true, created_by: editor.id });
    expect((await editor.client.rpc("move_source_to_campaign", { source: waiting, campaign })).error?.message).toBe("not_business");
  });
});
