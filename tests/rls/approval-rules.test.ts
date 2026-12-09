import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Approval rules: only owners write them, a rule narrows who approves the
// posts it covers, and a refused attempt is logged (and owners told) even
// though nothing else changes.

const DENIED = "42501";
const db = serviceClient();

let owner: TestUser;
let secondOwner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, secondOwner, editor, reviewer, stranger] = await Promise.all([
    createUser("rules-owner"),
    createUser("rules-owner-2"),
    createUser("rules-editor"),
    createUser("rules-reviewer"),
    createUser("rules-stranger"),
  ]);
});
afterAll(deleteCreatedUsers);

async function team(name: string, members: [TestUser, "owner" | "editor" | "reviewer"][] = [[editor, "editor"], [reviewer, "reviewer"]]) {
  const ws = await createWorkspace(owner, name);
  for (const [member, role] of members) await addMember(owner, ws, member, role);
  return ws;
}

type Channel = "instagram" | "facebook" | "bluesky";

/** A ready campaign with one checked post per entry, each with the signals given. */
async function posts(ws: string, entries: { channel: Channel; signals?: string[] }[], objective: "promotion" | "awareness" = "promotion") {
  const campaign = await db
    .from("campaigns")
    .insert({
      workspace_id: ws,
      name: "Rules",
      audience: "Everyone",
      objective,
      languages: ["en"],
      channels: [...new Set(entries.map((entry) => entry.channel))],
      desired_action: "learn_more",
      status: "ready",
    })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const inserted = await db
    .from("post_variants")
    .insert(
      entries.map((entry) => ({
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel: entry.channel,
        language: "en",
        headline: "Spring sale",
        caption: "Everything on sale.",
        cta: "Shop",
        slides: [],
        signals: entry.signals ?? [],
        checked_at: new Date().toISOString(),
      })),
    )
    .select("id");
  if (inserted.error) throw inserted.error;
  return inserted.data.map((row) => row.id);
}

const saveRule = (user: TestUser, ws: string, name: string, conditions: object, roles: ("owner" | "reviewer")[] = ["owner"], rule: string | null = null, enabled = true) =>
  user.client.rpc("save_approval_rule", { ws, rule: rule as never, rule_name: name, rule_enabled: enabled, conditions: conditions as never, roles });
const ruleId = (result: { data: unknown }) => (result.data as { id: string }).id;
const move = (user: TestUser, post: string, to: string) => user.client.rpc("transition_post", { post, to_status: to as never });
const outcome = (result: { data: unknown; error: { code?: string; message?: string } | null }) =>
  result.error ? `error:${result.error.message}` : ((result.data as { ok: boolean; denied?: string }).ok ? "ok" : (result.data as { denied: string }).denied);
const status = async (post: string) => (await db.from("post_variants").select("status, approved_by").eq("id", post).single()).data;
async function events(ws: string) {
  const { data } = await db.from("security_events").select("actor_id, kind, severity, action, reason, entity_id, data").eq("workspace_id", ws).order("first_seen");
  return data ?? [];
}
async function alerts(user: TestUser, ws: string) {
  const { data } = await user.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "security_alert");
  return data?.length ?? 0;
}
async function reviewRequests(user: TestUser, ws: string) {
  const { data } = await user.client.from("notifications").select("post_variant_id").eq("workspace_id", ws).eq("kind", "review_requested");
  return (data ?? []).map((row) => row.post_variant_id);
}

describe("writing rules", () => {
  it("is for owners; anyone else is refused, logged, and nothing is saved", async () => {
    const ws = await team("Write");
    const saved = await saveRule(owner, ws, "Prices need an owner", { signals: ["price", "discount"] });
    expect(outcome(saved)).toBe("ok");
    const { data: rows } = await reviewer.client.from("approval_rules").select("name, enabled, match, approver_roles").eq("workspace_id", ws);
    expect(rows).toEqual([{ name: "Prices need an owner", enabled: true, match: { signals: ["price", "discount"] }, approver_roles: ["owner"] }]);

    expect(outcome(await saveRule(editor, ws, "Mine", {}))).toBe("not_owner");
    expect(outcome(await saveRule(reviewer, ws, "Edited", {}, ["owner", "reviewer"], ruleId(saved)))).toBe("not_owner");
    expect(outcome(await reviewer.client.rpc("delete_approval_rule", { ws, rule: ruleId(saved) }))).toBe("not_owner");
    expect((await reviewer.client.from("approval_rules").select("name").eq("workspace_id", ws)).data).toEqual([{ name: "Prices need an owner" }]);
    expect((await events(ws)).map((event) => [event.actor_id, event.action, event.reason])).toEqual([
      [editor.id, "save_approval_rule", "not_owner"],
      [reviewer.id, "save_approval_rule", "not_owner"],
      [reviewer.id, "delete_approval_rule", "not_owner"],
    ]);

    // Tables are read-only to members; writes go through the functions.
    const direct = await owner.client.from("approval_rules").insert({ workspace_id: ws, name: "Direct" });
    expect(direct.error?.code).toBe(DENIED);
    const update = await owner.client.from("approval_rules").update({ enabled: false }).eq("workspace_id", ws).select("id");
    expect(update.error?.code ?? (update.data?.length === 0 ? "none" : "changed")).not.toBe("changed");

    expect(outcome(await owner.client.rpc("delete_approval_rule", { ws, rule: ruleId(saved) }))).toBe("ok");
    // Deleted meanwhile, in another tab: reported as gone, neither refused nor logged.
    expect((await owner.client.rpc("delete_approval_rule", { ws, rule: ruleId(saved) })).data).toEqual({ ok: false, gone: true });
    expect((await saveRule(owner, ws, "Edited", {}, ["owner"], ruleId(saved))).data).toEqual({ ok: false, gone: true });
    expect(await events(ws)).toHaveLength(3);
    const { data: audit } = await db.from("audit_log").select("action, actor_id").eq("workspace_id", ws).like("action", "approval_rule.%").order("created_at");
    expect(audit).toEqual([
      { action: "approval_rule.saved", actor_id: owner.id },
      { action: "approval_rule.deleted", actor_id: owner.id },
    ]);
  });

  it("refuses conditions it would not read, and rules that leave owners out", async () => {
    const ws = await team("Invalid", []);
    for (const conditions of [
      { content_types: ["memes"] },
      { signals: [] },
      { signals: ["colour"] },
      { channels: ["myspace"] },
      { objectives: ["anything"] },
      { languages: ["EN US"] },
      { signals: "price" },
      { signals: [null] },
      { languages: [7] },
      { channels: [["instagram"]] },
      [],
    ]) {
      expect(outcome(await saveRule(owner, ws, "Bad", conditions)), JSON.stringify(conditions)).toBe("error:invalid_rule");
    }
    expect(outcome(await saveRule(owner, ws, "Bad", {}, ["reviewer"]))).toBe("error:invalid_rule");
    expect(outcome(await saveRule(owner, ws, " ", {}))).toBe("error:invalid_rule");
    expect(outcome(await saveRule(owner, ws, "x".repeat(81), {}))).toBe("error:invalid_rule");
    expect((await db.from("approval_rules").select("id").eq("workspace_id", ws)).data).toEqual([]);
  });

  it("stays inside its workspace", async () => {
    const ws = await team("Mine");
    const other = await createWorkspace(stranger, "Theirs");
    const theirs = await saveRule(stranger, other, "Theirs", {});
    expect((await saveRule(owner, other, "Intruder", {})).error?.code).toBe(DENIED);
    expect((await owner.client.rpc("delete_approval_rule", { ws: other, rule: ruleId(theirs) })).error?.code).toBe(DENIED);
    // Through a workspace of their own, someone else's rule is simply not there.
    expect((await owner.client.rpc("delete_approval_rule", { ws, rule: ruleId(theirs) })).data).toEqual({ ok: false, gone: true });
    expect((await stranger.client.from("approval_rules").select("name").eq("workspace_id", other)).data).toEqual([{ name: "Theirs" }]);
    expect((await saveRule(owner, ws, "Moved", {}, ["owner"], ruleId(theirs))).data).toEqual({ ok: false, gone: true });
    expect((await owner.client.from("approval_rules").select("id").eq("workspace_id", other)).data).toEqual([]);
    expect((await owner.client.rpc("approval_rule_matches", { ws: other, conditions: {} })).error?.code).toBe(DENIED);
    expect(await events(other)).toEqual([]);
  });
});

describe("approving under a rule", () => {
  it("lets only owners approve the posts a rule covers; a reviewer's attempt is refused, logged and reported", async () => {
    const ws = await team("Approve");
    const rule = await saveRule(owner, ws, "Prices need an owner", { signals: ["price"] });
    const [priced, plain] = (await posts(ws, [{ channel: "instagram", signals: ["price", "date"] }, { channel: "facebook" }])) as [string, string];
    expect((await owner.client.rpc("approval_rule_matches", { ws, conditions: { signals: ["price"] } })).data).toBe(1);

    expect(outcome(await move(editor, priced, "in_review"))).toBe("ok");
    expect(outcome(await move(editor, plain, "in_review"))).toBe("ok");
    // Only the people who may approve a post are asked to.
    expect(await reviewRequests(reviewer, ws)).toEqual([plain]);
    expect((await reviewRequests(owner, ws)).sort()).toEqual([priced, plain].sort());

    expect((await reviewer.client.rpc("approval_requirements", { post: priced })).data).toEqual({ rules: ["Prices need an owner"], roles: ["owner"], eligible: false });
    expect((await owner.client.rpc("approval_requirements", { post: priced })).data).toEqual({ rules: ["Prices need an owner"], roles: ["owner"], eligible: true });
    expect((await reviewer.client.rpc("approval_requirements", { post: plain })).data).toEqual({ rules: [], roles: ["owner", "reviewer"], eligible: true });
    // The dashboard counts only what each person may approve.
    expect((await reviewer.client.rpc("posts_awaiting_my_approval", { ws })).data).toBe(1);
    expect((await owner.client.rpc("posts_awaiting_my_approval", { ws })).data).toBe(2);
    expect((await editor.client.rpc("posts_awaiting_my_approval", { ws })).data).toBe(0);

    const refused = await move(reviewer, priced, "approved");
    expect(refused.data).toEqual({ ok: false, denied: "rule_requires_owner", rule: "Prices need an owner" });
    expect(await status(priced)).toEqual({ status: "in_review", approved_by: null });
    expect(await events(ws)).toEqual([
      {
        actor_id: reviewer.id,
        kind: "approval_rule_denied",
        severity: "high",
        action: "approve",
        reason: "rule_requires_owner",
        entity_id: priced,
        data: { rule: "Prices need an owner", channel: "instagram", language: "en" },
      },
    ]);
    expect(await alerts(owner, ws)).toBe(1);
    expect(await alerts(reviewer, ws)).toBe(0);
    expect((await reviewer.client.from("security_events").select("id").eq("workspace_id", ws)).data).toEqual([]);

    // An editor is refused by role, whatever the rules say.
    expect(outcome(await move(editor, plain, "approved"))).toBe("role_cannot_approve");
    expect(outcome(await move(reviewer, plain, "approved"))).toBe("ok");
    expect(outcome(await move(owner, priced, "approved"))).toBe("ok");
    expect(await status(priced)).toEqual({ status: "approved", approved_by: owner.id });

    // Turned off, the rule covers nothing.
    await saveRule(owner, ws, "Prices need an owner", { signals: ["price"] }, ["owner"], ruleId(rule), false);
    const [later] = (await posts(ws, [{ channel: "instagram", signals: ["price"] }])) as [string];
    await move(editor, later, "in_review");
    expect(outcome(await move(reviewer, later, "approved"))).toBe("ok");
  });

  it("matches every condition it sets: channel, objective and language", async () => {
    const ws = await team("Conditions");
    await saveRule(owner, ws, "Meta promotions", { channels: ["instagram", "facebook"], objectives: ["promotion"], languages: ["en"] });
    await saveRule(owner, ws, "Reviewers welcome", {}, ["owner", "reviewer"]);
    const [instagram, bluesky] = (await posts(ws, [{ channel: "instagram" }, { channel: "bluesky" }])) as [string, string];
    const [awareness] = (await posts(ws, [{ channel: "facebook" }], "awareness")) as [string];
    for (const post of [instagram, bluesky, awareness]) await move(editor, post, "in_review");
    expect(outcome(await move(reviewer, instagram, "approved"))).toBe("rule_requires_owner");
    expect(outcome(await move(reviewer, bluesky, "approved"))).toBe("ok");
    expect(outcome(await move(reviewer, awareness, "approved"))).toBe("ok");
  });
});

describe("content type conditions", () => {
  it("cover posts of those types, and posts nothing has labelled yet, but not others", async () => {
    const ws = await team("Content types");
    await saveRule(owner, ws, "Promotional posts need an owner", { content_types: ["promotional"] });
    const [promo, info, unlabelled] = (await posts(ws, [{ channel: "instagram" }, { channel: "facebook" }, { channel: "bluesky" }])) as [string, string, string];
    // What the check leaves: the label (shown and settable) and the classifier's own reading.
    const label = async (post: string, type: "promotional" | "informative" | null, reading: "promotional" | "informative" | null = type) => {
      const { error } = await db
        .from("post_variants")
        .update({ content_type: type, content_type_source: type ? "classifier" : null, classified_type: reading })
        .eq("id", post);
      if (error) throw error;
    };
    await label(promo, "promotional");
    await label(info, "informative");
    await label(unlabelled, null, null);
    for (const post of [promo, info, unlabelled]) await move(editor, post, "in_review");
    expect(outcome(await move(reviewer, promo, "approved"))).toBe("rule_requires_owner");
    expect(outcome(await move(reviewer, info, "approved"))).toBe("ok");
    // Unlabelled: the rule still applies, rather than letting the post through unread.
    expect(outcome(await move(reviewer, unlabelled, "approved"))).toBe("rule_requires_owner");
  });

  it("cannot be dodged by the editor relabelling a promotional post", async () => {
    const ws = await team("Relabel");
    await saveRule(owner, ws, "Promotional posts need an owner", { content_types: ["promotional"] });
    const [post] = (await posts(ws, [{ channel: "instagram" }])) as [string];
    await db.from("post_variants").update({ content_type: "promotional", content_type_source: "classifier", classified_type: "promotional" }).eq("id", post);
    // The editor calls it informative, before or after submitting.
    expect((await editor.client.rpc("set_post_content_type", { post, new_type: "informative" })).error).toBeNull();
    await move(editor, post, "in_review");
    expect((await editor.client.rpc("set_post_content_type", { post, new_type: "informative" })).error).toBeNull();
    expect((await db.from("post_variants").select("content_type, classified_type").eq("id", post).single()).data).toEqual({
      content_type: "informative",
      classified_type: "promotional",
    });
    // The classifier still reads it as promotional, so the rule holds.
    expect(outcome(await move(reviewer, post, "approved"))).toBe("rule_requires_owner");
    expect(outcome(await move(owner, post, "approved"))).toBe("ok");
  });
});

describe("language conditions", () => {
  it("match a tag in any case, and a bare language covers its regional forms", async () => {
    const ws = await team("Languages");
    await saveRule(owner, ws, "Spanish and Brazilian Portuguese", { languages: ["es", "pt-br"] });
    const campaign = (await db.from("campaigns").insert({ workspace_id: ws, name: "L", audience: "All", objective: "promotion", languages: ["es-MX", "pt-BR", "pt-PT", "en"], channels: ["instagram"], desired_action: "learn_more", status: "ready" }).select("id").single()).data!.id;
    const rows = (await db.from("post_variants").insert(["es-MX", "pt-BR", "pt-PT", "en"].map((language) => ({ workspace_id: ws, campaign_id: campaign, channel: "instagram" as const, language, headline: "H", caption: "C", cta: "Go", slides: [], checked_at: new Date().toISOString() }))).select("id, language")).data!;
    const result: Record<string, string> = {};
    for (const row of rows) {
      await move(editor, row.id, "in_review");
      result[row.language] = outcome(await move(reviewer, row.id, "approved"));
    }
    expect(result).toEqual({ "es-MX": "rule_requires_owner", "pt-BR": "rule_requires_owner", "pt-PT": "ok", en: "ok" });
  });
});

describe("approving your own post", () => {
  it("is allowed for an owner even while someone else could approve it, and recorded as such", async () => {
    const ws = await team("Two owners", [[secondOwner, "owner"], [editor, "editor"]]);
    const [post, other] = (await posts(ws, [{ channel: "instagram" }, { channel: "facebook" }])) as [string, string];
    await move(owner, post, "in_review");
    expect(outcome(await move(owner, post, "approved"))).toBe("ok");
    const { data: audit } = await db.from("audit_log").select("action").eq("entity_id", post).like("action", "post.%");
    expect(audit).toEqual([{ action: "post.self_approved" }]);
    await move(owner, other, "in_review");
    expect(outcome(await move(secondOwner, other, "approved"))).toBe("ok");
  });

  it("is allowed, and recorded as such, when nobody else may", async () => {
    // An owner and an editor: nobody else can approve what the owner submits.
    const ws = await team("Owner and editor", [[editor, "editor"]]);
    const [post] = (await posts(ws, [{ channel: "instagram" }])) as [string];
    await move(owner, post, "in_review");
    expect(outcome(await move(owner, post, "approved"))).toBe("ok");
    const { data: audit } = await db.from("audit_log").select("action").eq("entity_id", post).like("action", "post.%");
    expect(audit).toEqual([{ action: "post.self_approved" }]);

    // A rule takes the reviewer out, so the owner approves their own priced post.
    const ruled = await team("Owner, reviewer and a rule");
    await saveRule(owner, ruled, "Prices need an owner", { signals: ["price"] });
    const [priced, plain] = (await posts(ruled, [{ channel: "instagram", signals: ["price"] }, { channel: "facebook" }])) as [string, string];
    await move(owner, priced, "in_review");
    await move(owner, plain, "in_review");
    expect(outcome(await move(owner, plain, "approved"))).toBe("ok");
    expect(outcome(await move(owner, priced, "approved"))).toBe("ok");
    const { data: ruledAudit } = await db.from("audit_log").select("action").eq("entity_id", priced).like("action", "post.%");
    expect(ruledAudit).toEqual([{ action: "post.self_approved" }]);
  });
});
