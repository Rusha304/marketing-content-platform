import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import type { Database } from "@/lib/db/types";
import { BODY_FONT_KEYS, HEADING_FONT_KEYS } from "@/lib/design/fonts";
import { addMember, anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";

// Each block sets up its own workspace and rows, so any test can run alone.

const DENIED = "42501";
const CHECK = "23514";
const db = serviceClient();

let alice: TestUser; // owner of every workspace below
let bob: TestUser; // owner of a workspace of his own only
let editor: TestUser;
let reviewer: TestUser;

const colors = { ...DEFAULT_COLORS, primary: "#0f766e" };
const fonts = { heading: "black-han-sans", body: "nanum-myeongjo" };

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("alice"),
    createUser("bob"),
    createUser("editor"),
    createUser("reviewer"),
  ]);
  await createWorkspace(bob, "Bob's");
});

afterAll(deleteCreatedUsers);

/** A workspace owned by Alice, with an editor and a reviewer. */
async function team(name: string) {
  const ws = await createWorkspace(alice, name);
  await addMember(alice, ws, editor, "editor");
  await addMember(alice, ws, reviewer, "reviewer");
  return ws;
}

async function source(ws: string, name: string, mime: string) {
  const { data, error } = await db
    .from("sources")
    .insert({
      workspace_id: ws,
      kind: "file",
      role: "asset_only",
      title: name,
      mime,
      storage_path: `${ws}/${crypto.randomUUID()}/${name}`,
      status: "ready",
    })
    .select("id, storage_path")
    .single();
  if (error) throw error;
  return { id: data.id, path: data.storage_path! };
}

async function kitWithLogo(ws: string, logo: string) {
  const { error } = await db.from("brand_kits").insert({ workspace_id: ws, colors, fonts, logo_source_id: logo });
  if (error) throw error;
}

type Kit = { colors?: Record<string, string | null>; fonts?: Record<string, string | null>; notes?: string };
const save = (user: TestUser, ws: string, kit: Kit = {}) =>
  user.client.rpc("save_brand_kit", {
    ws,
    kit_colors: kit.colors ?? colors,
    kit_fonts: kit.fonts ?? fonts,
    kit_voice_notes: kit.notes ?? "Warm and plain.",
  });

const setLogo = (user: TestUser, ws: string, logo: string | null) =>
  user.client.rpc("set_brand_logo", {
    ws,
    // The generated types say string; the function takes null to clear.
    logo: logo as string,
    default_colors: DEFAULT_COLORS,
    default_fonts: DEFAULT_FONTS,
  });

const kitOf = async (ws: string) =>
  (await db.from("brand_kits").select("logo_source_id, colors, fonts, voice_notes").eq("workspace_id", ws).maybeSingle()).data;

describe("the brand kit", () => {
  it("is saved by an owner and seen by every member, but not by other workspaces", async () => {
    const ws = await team("Seen by all");
    expect((await save(alice, ws)).error).toBeNull();
    for (const member of [alice, editor, reviewer]) {
      const { data } = await member.client.from("brand_kits").select("colors, fonts, voice_notes").eq("workspace_id", ws).single();
      expect(data).toEqual({ colors, fonts, voice_notes: "Warm and plain." });
    }
    expect((await bob.client.from("brand_kits").select("id").eq("workspace_id", ws)).data).toEqual([]);
  });

  it("cannot be created by anyone but an owner", async () => {
    const ws = await team("No kit yet");
    for (const user of [editor, reviewer, bob]) {
      expect((await save(user, ws)).error?.code).toBe(DENIED);
      expect((await setLogo(user, ws, null)).error?.code).toBe(DENIED);
      const insert = await user.client.from("brand_kits").insert({ workspace_id: ws, colors, fonts });
      expect(insert.error?.code).toBe(DENIED);
    }
    expect(await kitOf(ws)).toBeNull();
  });

  it("cannot be changed by anyone but an owner", async () => {
    const ws = await team("Owners only");
    expect((await save(alice, ws)).error).toBeNull();
    for (const user of [editor, reviewer, bob]) {
      expect((await save(user, ws, { notes: "Hijacked" })).error?.code).toBe(DENIED);
      expect((await setLogo(user, ws, null)).error?.code).toBe(DENIED);
      const update = await user.client.from("brand_kits").update({ voice_notes: "Hijacked" }).eq("workspace_id", ws).select("id");
      expect(update.data ?? []).toEqual([]);
    }
    expect((await kitOf(ws))?.voice_notes).toBe("Warm and plain.");
  });

  describe("refuses, even straight through the API,", () => {
    let ws: string;
    beforeAll(async () => {
      ws = await team("Checks");
    });

    it.each<[string, Kit]>([
      ["an upper-case colour", { colors: { ...colors, text: "#FFFFFF" } }],
      ["a colour name", { colors: { ...colors, accent: "red" } }],
      ["a missing colour", { colors: { primary: "#000000", secondary: "#000000", accent: "#000000", background: "#ffffff" } }],
      ["an extra colour", { colors: { ...colors, extra: "#000000" } }],
      ["five colours with a wrong name", { colors: { primary: "#000000", secondary: "#000000", accent: "#000000", background: "#ffffff", ink: "#000000" } }],
      ["a colour that is not text", { colors: { ...colors, text: null } }],
      ["an unknown font", { fonts: { heading: "comic-sans", body: "noto-sans-kr" } }],
      ["a display font for body text", { fonts: { heading: "noto-sans-kr", body: "black-han-sans" } }],
      ["a missing font", { fonts: { heading: "noto-sans-kr", body: null } }],
      ["an extra font", { fonts: { heading: "noto-sans-kr", body: "noto-sans-kr", caption: "noto-sans-kr" } }],
      ["voice notes over 2,000 characters", { notes: "x".repeat(2001) }],
    ])("%s", async (_label, kit) => {
      expect((await save(alice, ws, kit)).error?.code).toBe(CHECK);
      expect(await kitOf(ws)).toBeNull();
    });
  });

  it("takes only an uploaded image from its own workspace as the logo, from the first save on", async () => {
    const ws = await team("Logo rules");
    const image = await source(ws, "logo.png", "image/png");
    const pdf = await source(ws, "brochure.pdf", "application/pdf");
    const theirs = await source(await createWorkspace(alice, "Elsewhere"), "their-logo.png", "image/png");

    // Before any kit exists: the first save goes through the same check.
    expect((await setLogo(alice, ws, pdf.id)).error?.message).toBe("logo_not_image");
    expect((await setLogo(alice, ws, theirs.id)).error?.message).toBe("logo_not_image");
    expect(await kitOf(ws)).toBeNull();

    expect((await setLogo(alice, ws, image.id)).error).toBeNull();
    const direct = await alice.client.from("brand_kits").update({ logo_source_id: pdf.id }).eq("workspace_id", ws);
    expect(direct.error?.message).toBe("logo_not_image");
    expect((await kitOf(ws))?.logo_source_id).toBe(image.id);
  });

  it("tells someone outside the workspace nothing about its files", async () => {
    const ws = await team("Private files");
    const image = await source(ws, "logo.png", "image/png");
    const pdf = await source(ws, "brochure.pdf", "application/pdf");
    const answers = [];
    for (const id of [image.id, pdf.id, crypto.randomUUID()]) {
      const { error } = await setLogo(bob, ws, id);
      answers.push(`${error?.code} ${error?.message}`);
    }
    expect(new Set(answers).size).toBe(1);
  });

  it("keeps its logo file safe from an editor, but not from an owner", async () => {
    const ws = await team("Logo file");
    const image = await source(ws, "logo.png", "image/png");
    await kitWithLogo(ws, image.id);

    expect((await editor.client.from("sources").delete().eq("id", image.id).select("id")).data).toEqual([]);
    const other = await source(ws, "other.png", "image/png");
    expect((await editor.client.from("sources").delete().eq("id", other.id).select("id")).data).toHaveLength(1);

    expect((await alice.client.from("sources").delete().eq("id", image.id).select("id")).data).toHaveLength(1);
    expect(await kitOf(ws)).toMatchObject({ logo_source_id: null, colors });
  });

  it("drops a logo whose stored bytes turn out not to be an image", async () => {
    const ws = await team("Not an image");
    // Declared as PNG by the browser, before the job runner reads the bytes.
    const upload = await source(ws, "brochure.png", "image/png");
    await kitWithLogo(ws, upload.id);
    await db.from("sources").update({ mime: "application/pdf" }).eq("id", upload.id);
    expect((await kitOf(ws))?.logo_source_id).toBeNull();
  });

  it("records who changed it and what", async () => {
    const ws = await team("Audit");
    const image = await source(ws, "logo.png", "image/png");
    const accent = { ...colors, accent: "#b45309" };
    const plain = { heading: "noto-sans-kr", body: "noto-sans-kr" };
    await save(alice, ws);
    await save(alice, ws, { colors: accent });
    await save(alice, ws, { colors: accent, fonts: plain });
    await save(alice, ws, { colors: accent, fonts: plain, notes: "Plain." });
    // Saving the same values again changes nothing, so records nothing.
    await save(alice, ws, { colors: accent, fonts: plain, notes: "Plain." });
    await setLogo(alice, ws, image.id);

    const { data } = await alice.client
      .from("audit_log")
      .select("actor_id, data")
      .eq("workspace_id", ws)
      .eq("action", "brand_kit.updated")
      .order("created_at");
    expect(data).toEqual([
      { actor_id: alice.id, data: { changed: ["logo", "colors", "fonts", "voice_notes"] } },
      { actor_id: alice.id, data: { changed: ["colors"] } },
      { actor_id: alice.id, data: { changed: ["fonts"] } },
      { actor_id: alice.id, data: { changed: ["voice_notes"] } },
      { actor_id: alice.id, data: { changed: ["logo"] } },
    ]);
  });

  it("allows the same fonts in the database as in the app", async () => {
    await inRolledBackTransaction(async (pg) => {
      const { rows } = await pg.query<{ heading: string[]; body: string[] }>(
        "select private.brand_heading_fonts() as heading, private.brand_body_fonts() as body",
      );
      expect(rows[0]).toEqual({ heading: HEADING_FONT_KEYS, body: BODY_FONT_KEYS });
    });
  });
});

describe("asset descriptions", () => {
  let ws: string;
  let image: { id: string; path: string };

  beforeAll(async () => {
    ws = await team("Descriptions");
    image = await source(ws, "photo.png", "image/png");
  });

  async function asset(description: string | null, edited = false) {
    const { data, error } = await db
      .from("assets")
      .insert({
        workspace_id: ws,
        source_id: image.id,
        bucket: "assets",
        storage_path: `${ws}/${image.id}/${crypto.randomUUID()}.webp`,
        kind: "image",
        description,
        description_edited: edited,
      })
      .select("id")
      .single();
    if (error) throw error;
    return data.id;
  }
  const read = async (id: string) =>
    (await db.from("assets").select("description, description_edited").eq("id", id).single()).data;

  it("can be written by owners and editors, but not reviewers or other workspaces", async () => {
    const id = await asset(null);
    const byEditor = await editor.client.from("assets").update({ description: "Storefront at dusk" }).eq("id", id).select("id");
    expect(byEditor.data).toHaveLength(1);
    expect(await read(id)).toEqual({ description: "Storefront at dusk", description_edited: true });
    for (const user of [reviewer, bob]) {
      const update = await user.client.from("assets").update({ description: "Hijacked" }).eq("id", id).select("id");
      expect(update.data ?? []).toEqual([]);
    }
    expect((await read(id))?.description).toBe("Storefront at dusk");
  });

  it.each<[string, () => Database["public"]["Tables"]["assets"]["Update"]]>([
    ["its file", () => ({ storage_path: "elsewhere/x.png" })],
    ["its bucket", () => ({ bucket: "renders" })],
    // The same workspace, so only the column grant can refuse it.
    ["its workspace", () => ({ workspace_id: ws })],
    ["the hand-written flag", () => ({ description_edited: false })],
  ])("cannot have %s changed from the browser", async (_label, change) => {
    const id = await asset(null);
    const { error } = await editor.client.from("assets").update(change()).eq("id", id);
    expect(error?.code).toBe(DENIED);
  });

  it("are limited to 1,000 characters", async () => {
    const id = await asset(null);
    const { error } = await editor.client.from("assets").update({ description: "x".repeat(1001) }).eq("id", id);
    expect(error?.code).toBe(CHECK);
  });

  it("written by hand are kept when the job runner describes the asset again", async () => {
    const id = await asset("Storefront at dusk", true);
    await db.from("assets").update({ description: "A model's caption" }).eq("id", id);
    expect(await read(id)).toEqual({ description: "Storefront at dusk", description_edited: true });
  });

  it("written by a model are replaced freely", async () => {
    const id = await asset("Old caption");
    await db.from("assets").update({ description: "New caption" }).eq("id", id);
    expect(await read(id)).toEqual({ description: "New caption", description_edited: false });
  });

  it("cleared by hand go back to the model", async () => {
    const id = await asset("Storefront at dusk", true);
    await editor.client.from("assets").update({ description: null }).eq("id", id);
    expect(await read(id)).toEqual({ description: null, description_edited: false });
    await db.from("assets").update({ description: "A model's caption" }).eq("id", id);
    expect((await read(id))?.description).toBe("A model's caption");
  });
});

describe("searching assets", () => {
  let ws: string;
  let many: string;

  beforeAll(async () => {
    ws = await team("Search");
    const photo = await source(ws, "photo.png", "image/png");
    const video = await source(ws, "clip.mp4", "video/mp4");
    const pdf = await source(ws, "brochure.pdf", "application/pdf");
    const rows = [
      { source_id: photo.id, bucket: "sources", storage_path: photo.path, kind: "image" as const, description: "Red autumn sale banner" },
      { source_id: video.id, bucket: "sources", storage_path: video.path, kind: "video" as const, description: null },
      { source_id: video.id, bucket: "assets", storage_path: `${ws}/${video.id}/frame-0.webp`, kind: "image" as const, description: "Keyframe: storefront at dusk" },
      { source_id: pdf.id, bucket: "assets", storage_path: `${ws}/${pdf.id}/preview.png`, kind: "image" as const, description: "가을 신상품 50% 할인 포스터" },
    ];
    const inserted = await db.from("assets").insert(rows.map((row) => ({ workspace_id: ws, ...row })));
    if (inserted.error) throw inserted.error;

    many = await createWorkspace(alice, "Many assets");
    const lots = Array.from({ length: 105 }, (_, i) => ({
      workspace_id: many,
      bucket: "assets",
      storage_path: `${many}/lots/${i}.webp`,
      kind: "image" as const,
      description: `Asset ${i}`,
    }));
    const filled = await db.from("assets").insert(lots);
    if (filled.error) throw filled.error;
  });

  type Extra = { only_kind?: "image" | "video"; page_size?: number; page_offset?: number };
  const search = (user: TestUser, query: string, extra: Extra = {}, where = ws) =>
    user.client.rpc("search_assets", { ws: where, query, ...extra });
  const count = (user: TestUser, query: string, extra: Pick<Extra, "only_kind"> = {}, where = ws) =>
    user.client.rpc("count_assets", { ws: where, query, ...extra });

  it.each([
    ["", 4],
    ["storefront", 1],
    ["STOREFRONT", 1],
    ["가을", 1],
    ["50%", 1],
    ["brochure", 1],
    ["clip.mp4", 2],
    ["%", 1],
    ["_", 0],
    ["a,b)", 0],
    ["or(id.neq.0)", 0],
    ["'; drop table assets; --", 0],
  ])("for %j finds %i", async (query, expected) => {
    const found = await search(reviewer, query);
    expect(found.error).toBeNull();
    expect(found.data).toHaveLength(expected);
    expect((await count(reviewer, query)).data).toBe(expected);
  });

  it("filters by kind", async () => {
    expect((await search(reviewer, "", { only_kind: "video" })).data?.map((row) => row.kind)).toEqual(["video"]);
    expect((await count(reviewer, "", { only_kind: "image" })).data).toBe(3);
    expect((await count(reviewer, "clip", { only_kind: "image" })).data).toBe(1);
  });

  it("pages at most 100 at a time", async () => {
    expect((await count(alice, "", {}, many)).data).toBe(105);
    expect((await search(alice, "", { page_size: 500 }, many)).data).toHaveLength(100);
    expect((await search(alice, "", { page_size: 10, page_offset: 100 }, many)).data).toHaveLength(5);
    const first = (await search(alice, "", { page_size: 3 }, many)).data!.map((row) => row.id);
    const second = (await search(alice, "", { page_size: 3, page_offset: 3 }, many)).data!.map((row) => row.id);
    expect(first.filter((id) => second.includes(id))).toEqual([]);
  });

  it("shows nothing from another workspace", async () => {
    expect((await search(bob, "")).data).toEqual([]);
    expect((await count(bob, "")).data).toBe(0);
  });

  it("is closed to people who are not signed in", async () => {
    const { error } = await anonClient().rpc("search_assets", { ws, query: "" });
    expect(error?.code).toBe(DENIED);
  });
});
