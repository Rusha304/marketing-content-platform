import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { recomputeConflicts } from "@/lib/jobs/handlers/crosscheck";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Each campaign owns its own material: business files (the Library) go to
// every campaign, a campaign's own files to that campaign alone.

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer] = await Promise.all([createUser("material-owner"), createUser("material-editor"), createUser("material-reviewer")]);
});
afterAll(deleteCreatedUsers);

async function team(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

/** A ready fact source, inserted as existing rows were: none of the new columns set. */
async function source(ws: string, title: string, extra: { created_by?: string; pending_campaign?: boolean } = {}) {
  const { data, error } = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title, status: "ready", ...extra })
    .select("id, business, campaign_id")
    .single();
  if (error) throw error;
  return data;
}

/** A price read from a source, checked and comparable. */
async function price(ws: string, sourceId: string, subject: string, amount: number) {
  const { data, error } = await db
    .from("facts")
    .insert({
      workspace_id: ws,
      source_id: sourceId,
      subject,
      attribute: "price",
      value_text: `$${amount.toFixed(2)}`,
      value_number: amount,
      currency: "USD",
      status: "confirmed",
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

async function image(ws: string, sourceId: string) {
  const { data, error } = await db
    .from("assets")
    .insert({ workspace_id: ws, source_id: sourceId, bucket: "assets", storage_path: `${ws}/${sourceId}/${crypto.randomUUID()}.webp`, kind: "image" })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

const brief = (ws: string, name: string) => ({
  ws,
  campaign_name: name,
  campaign_audience: "Coffee lovers nearby",
  campaign_objective: "promotion" as const,
  campaign_objective_details: "",
  campaign_languages: ["en"],
  campaign_channels: ["bluesky" as const],
  campaign_action: "learn_more" as const,
  campaign_link: "",
  campaign_message: "",
});

/** A file the user dropped in the new-campaign form, waiting for its campaign. */
async function dropped(ws: string, user: TestUser, title: string) {
  const { data, error } = await user.client.rpc("create_file_source", {
    ws,
    source_role: "fact_source",
    file_name: title,
    file_mime: "application/pdf",
    file_size: 1000,
    for_campaign: true,
  });
  if (error) throw error;
  const id = data[0]!.source_id;
  // As the job runner leaves it once read.
  await db.from("sources").update({ status: "ready" }).eq("id", id);
  return id;
}

async function sourcesOf(campaign: string) {
  const { data } = await db.from("campaign_sources").select("source_id").eq("campaign_id", campaign);
  return (data ?? []).map((row) => row.source_id).sort();
}

const vector = JSON.stringify(Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === 0 ? 1 : 0)));

describe("campaign material", { timeout: 60_000 }, () => {
  it("keeps every existing source a business file", async () => {
    const ws = await team("Existing");
    const menu = await source(ws, "Menu");
    expect(menu).toMatchObject({ business: true, campaign_id: null });
  });

  it("gives a new campaign every business file and its own files, never another campaign's", async () => {
    const ws = await team("Cafe");
    const menu = await source(ws, "Menu");
    const website = await source(ws, "Website");
    const winterFlyer = await dropped(ws, editor, "winter-flyer.pdf");

    const winter = await editor.client.rpc("create_campaign", { ...brief(ws, "Winter lattes"), campaign_files: [winterFlyer] });
    expect(winter.error).toBeNull();
    expect(await sourcesOf(winter.data!)).toEqual([menu.id, website.id, winterFlyer].sort());
    const flyerRow = (await db.from("sources").select("campaign_id, pending_campaign, business").eq("id", winterFlyer).single()).data;
    expect(flyerRow).toEqual({ campaign_id: winter.data, pending_campaign: false, business: false });

    // The next campaign gets the business files only; the winter flyer stays the winter campaign's.
    const spring = await editor.client.rpc("create_campaign", brief(ws, "Spring"));
    expect(spring.error).toBeNull();
    expect(await sourcesOf(spring.data!)).toEqual([menu.id, website.id].sort());

    // Nor can it be named: not as a business file, nor as a file waiting for a campaign.
    const named = await editor.client.rpc("create_campaign", { ...brief(ws, "Sneaky"), source_ids: [menu.id, winterFlyer] });
    expect(named.error?.message).toBe("invalid_sources");
    const taken = await editor.client.rpc("create_campaign", { ...brief(ws, "Sneaky"), campaign_files: [winterFlyer] });
    expect(taken.error?.message).toBe("invalid_sources");
    const suggestion = await editor.client.rpc("request_campaign_suggestion", { ws, source_ids: [winterFlyer] });
    expect(suggestion.error?.message).toBe("invalid_sources");
  });

  it("keeps the old source_ids API: a chosen list of business files", async () => {
    const ws = await team("Old callers");
    const menu = await source(ws, "Menu");
    await source(ws, "Website");
    const { data, error } = await owner.client.rpc("create_campaign", { ...brief(ws, "Chosen"), source_ids: [menu.id] });
    expect(error).toBeNull();
    expect(await sourcesOf(data!)).toEqual([menu.id]);
  });

  it("only attaches the person's own files waiting for a campaign", async () => {
    const ws = await team("Whose files");
    const mine = await dropped(ws, editor, "mine.pdf");
    const { error } = await owner.client.rpc("create_campaign", { ...brief(ws, "Not yours"), campaign_files: [mine] });
    expect(error?.message).toBe("invalid_sources");
    const menu = await source(ws, "Menu");
    const business = await owner.client.rpc("create_campaign", { ...brief(ws, "Not yours"), campaign_files: [menu.id] });
    expect(business.error?.message).toBe("invalid_sources");
  });

  it("keeps a typed offer as the campaign's own confirmed detail", async () => {
    const ws = await team("Offer");
    const { data, error } = await editor.client.rpc("create_campaign", { ...brief(ws, "Latte week"), campaign_offer: " 20% off lattes, Dec 1–14 " });
    expect(error).toBeNull();
    const facts = (await db.from("facts").select("campaign_id, source_id, value_text, status").eq("campaign_id", data!)).data;
    expect(facts).toEqual([{ campaign_id: data, source_id: null, value_text: "20% off lattes, Dec 1–14", status: "confirmed" }]);
    const used = await db.rpc("campaign_facts", { campaign: data!, query: vector, k: 40 });
    expect(used.data?.map((fact) => fact.value_text)).toContain("20% off lattes, Dec 1–14");
  });

  it("never shows a campaign another campaign's facts or photos", async () => {
    const ws = await team("Two campaigns");
    const menu = await source(ws, "Menu");
    const menuPrice = await price(ws, menu.id, "Latte", 4);
    const menuPhoto = await image(ws, menu.id);
    const flyerA = await dropped(ws, editor, "a.pdf");
    const priceA = await price(ws, flyerA, "Latte", 3.5);
    const photoA = await image(ws, flyerA);
    const a = (await editor.client.rpc("create_campaign", { ...brief(ws, "A"), campaign_files: [flyerA] })).data!;
    const flyerB = await dropped(ws, editor, "b.pdf");
    const priceB = await price(ws, flyerB, "Latte", 3);
    const photoB = await image(ws, flyerB);
    const b = (await editor.client.rpc("create_campaign", { ...brief(ws, "B"), campaign_files: [flyerB] })).data!;
    // A file still waiting for its campaign is no one's yet.
    const waiting = await dropped(ws, editor, "waiting.pdf");
    const waitingPhoto = await image(ws, waiting);

    const factsOf = async (campaign: string) =>
      ((await db.rpc("campaign_facts", { campaign, query: vector, k: 40 })).data ?? []).map((fact) => fact.id).sort();
    expect(await factsOf(a)).toEqual([menuPrice, priceA].sort());
    expect(await factsOf(b)).toEqual([menuPrice, priceB].sort());

    const photosOf = async (campaign: string) =>
      ((await db.rpc("campaign_assets", { campaign }).select("id").eq("kind", "image")).data ?? []).map((asset) => asset.id).sort();
    expect(await photosOf(a)).toEqual([menuPhoto, photoA].sort());
    expect(await photosOf(b)).toEqual([menuPhoto, photoB].sort());
    expect(await photosOf(a)).not.toContain(waitingPhoto);

    // Only the job runner reads them.
    const browser = await editor.client.rpc("campaign_assets", { campaign: a });
    expect(browser.error).not.toBeNull();

    // The pictures people pick from: business ones in the Library, plus one campaign's own in its graphics.
    const picked = async (campaign?: string) =>
      ((await editor.client.rpc("search_assets", { ws, only_kind: "image", page_size: 100, ...(campaign ? { for_campaign: campaign } : {}) })).data ?? [])
        .map((asset) => asset.id)
        .sort();
    expect(await picked()).toEqual([menuPhoto]);
    expect(await picked(a)).toEqual([menuPhoto, photoA].sort());
    expect((await editor.client.rpc("count_assets", { ws, only_kind: "image", for_campaign: b })).data).toBe(2);
    expect(await picked(b)).not.toContain(waitingPhoto);
  });

  it("keeps the brand logo a business file", async () => {
    const ws = await team("Logo");
    const picture = async (extra: { pending_campaign?: boolean; created_by?: string }) => {
      const id = crypto.randomUUID();
      const { error } = await db.from("sources").insert({
        id, workspace_id: ws, kind: "file", role: "asset_only", title: "logo.png", mime: "image/png",
        storage_path: `${ws}/${id}/logo.png`, status: "ready", ...extra,
      });
      if (error) throw error;
      return id;
    };
    const business = await picture({});
    const waiting = await picture({ pending_campaign: true, created_by: editor.id });
    const setLogo = (logo: string) => owner.client.rpc("set_brand_logo", { ws, logo, default_colors: DEFAULT_COLORS, default_fonts: DEFAULT_FONTS });
    expect((await setLogo(waiting)).error?.message).toBe("logo_not_image");
    expect((await setLogo(business)).error).toBeNull();
  });

  it("checks conflicts only within one campaign plus nothing across campaigns, and a campaign file beats a business file", async () => {
    const ws = await team("Conflicts");
    const menu = await source(ws, "Menu");
    await price(ws, menu.id, "Latte", 4);
    const flyerA = await dropped(ws, editor, "a.pdf");
    await price(ws, flyerA, "Latte", 3.5);
    await editor.client.rpc("create_campaign", { ...brief(ws, "A"), campaign_files: [flyerA] });
    const flyerB = await dropped(ws, editor, "b.pdf");
    await price(ws, flyerB, "Latte", 3);
    await editor.client.rpc("create_campaign", { ...brief(ws, "B"), campaign_files: [flyerB] });

    await recomputeConflicts(db, ws);
    const none = await db.from("fact_conflicts").select("id").eq("workspace_id", ws).eq("status", "open");
    expect(none.data).toEqual([]);

    // Two business files that disagree still clash.
    const website = await source(ws, "Website");
    await price(ws, website.id, "Latte", 4.5);
    await recomputeConflicts(db, ws);
    const open = await db.from("fact_conflicts").select("id").eq("workspace_id", ws).eq("status", "open");
    expect(open.data).toHaveLength(1);
    const members = await db.from("facts").select("source_id").eq("conflict_id", open.data![0]!.id);
    expect(members.data!.map((row) => row.source_id).sort()).toEqual([menu.id, website.id].sort());
  });

  it("lets nobody in a browser move a file between campaigns, and lets editors keep an offer-like file as a business file", async () => {
    const ws = await team("Browser");
    const menu = await source(ws, "Menu");
    const moved = await owner.client.from("sources").update({ pending_campaign: true }).eq("id", menu.id).select("id");
    expect(moved.error ?? moved.data?.length === 0).toBeTruthy();

    expect((await reviewer.client.rpc("dismiss_offer_hint", { source: menu.id })).error?.message).toBe("not_allowed");
    expect((await editor.client.rpc("dismiss_offer_hint", { source: menu.id })).error).toBeNull();
    expect((await db.from("sources").select("offer_hint_dismissed").eq("id", menu.id).single()).data).toEqual({ offer_hint_dismissed: true });
  });

  it("waits for a campaign's own files to be read before writing it", async () => {
    const ws = await team("Read first");
    const { data } = await editor.client.rpc("create_file_source", {
      ws, source_role: "fact_source", file_name: "flyer.pdf", file_mime: "application/pdf", file_size: 1000, for_campaign: true,
    });
    const flyer = data![0]!.source_id;
    const early = await editor.client.rpc("create_campaign", { ...brief(ws, "Too soon"), campaign_files: [flyer] });
    expect(early.error?.message).toBe("files_reading");
    // Waiting for a model to read it is still not read.
    await db.from("sources").update({ status: "needs_model" }).eq("id", flyer);
    expect((await editor.client.rpc("create_campaign", { ...brief(ws, "Still too soon"), campaign_files: [flyer] })).error?.message).toBe("files_reading");
    await db.from("sources").update({ status: "ready" }).eq("id", flyer);
    expect((await editor.client.rpc("create_campaign", { ...brief(ws, "Read"), campaign_files: [flyer] })).error).toBeNull();
  });

  it("keeps the same file once per place: business, each campaign, each person's waiting files", async () => {
    const ws = await team("Same flyer");
    const hash = "a".repeat(64);
    const mark = (id: string) => db.from("sources").update({ sha256: hash }).eq("id", id);
    const menu = await source(ws, "Menu");
    expect((await mark(menu.id)).error).toBeNull();
    // The same bytes dropped for a campaign by two people, and used by two campaigns.
    const mine = await dropped(ws, editor, "flyer.pdf");
    const theirs = await dropped(ws, owner, "flyer.pdf");
    expect((await mark(mine)).error).toBeNull();
    expect((await mark(theirs)).error).toBeNull();
    const again = await dropped(ws, editor, "flyer again.pdf");
    expect((await mark(again)).error?.code).toBe("23505");
    await editor.client.rpc("create_campaign", { ...brief(ws, "Spring"), campaign_files: [mine] });
    await owner.client.rpc("create_campaign", { ...brief(ws, "Summer"), campaign_files: [theirs] });
    const owned = await db.from("sources").select("campaign_id").in("id", [mine, theirs]);
    expect(new Set(owned.data!.map((row) => row.campaign_id)).size).toBe(2);
  });
});
