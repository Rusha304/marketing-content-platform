import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encrypt } from "@/lib/security/crypto";
import {
  addMember,
  createUser,
  createWorkspace,
  deleteCreatedUsers,
  memberId,
  serviceClient,
  sessionOf,
  signInAgain,
  type Db,
  type TestUser,
} from "./clients";
import { inRolledBackTransaction } from "./database";

// Taking access away: suspension, ended sessions and signed-out sessions cut
// a person off from the very next request, everywhere, and each refusal is
// logged. Suspended members count for nothing: not as approvers, owners or
// the workspace's only member.

const DENIED = "42501";
const db = serviceClient();

let owner: TestUser;
let coOwner: TestUser;
let editor: TestUser;
let reviewer: TestUser;

beforeAll(async () => {
  [owner, coOwner, editor, reviewer] = await Promise.all([
    createUser("access-owner"),
    createUser("access-co-owner"),
    createUser("access-editor"),
    createUser("access-reviewer"),
  ]);
});
afterAll(deleteCreatedUsers);

let tables: string[] = [];
beforeAll(async () => {
  // Every table with row-level security, read from the catalog, so tables added later are covered too.
  await inRolledBackTransaction(async (pg) => {
    const { rows } = await pg.query<{ name: string }>(
      "select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity order by 1",
    );
    tables = rows.map((row) => row.name);
  });
});

/** Rows a client can see in every table. A refused read counts as none. */
async function visible(client: Db) {
  const counts = await Promise.all(
    tables.map(async (table) => {
      const { count, error } = await client.from(table as never).select("*", { count: "exact", head: true });
      return [table, error ? 0 : (count ?? 0)] as const;
    }),
  );
  return Object.fromEntries(counts) as Record<string, number>;
}
const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, count) => sum + count, 0);

/** A workspace with a campaign, a post, a file and an approval rule, so there is something to see. */
async function stocked(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  const campaign = (
    await db
      .from("campaigns")
      .insert({ workspace_id: ws, name: "Spring", audience: "All", objective: "promotion", languages: ["en"], channels: ["bluesky"], desired_action: "learn_more", status: "ready" })
      .select("id")
      .single()
  ).data!.id;
  await db.from("post_variants").insert({ workspace_id: ws, campaign_id: campaign, channel: "bluesky", language: "en", headline: "Spring", caption: "Sale.", cta: "Shop", slides: [], checked_at: new Date().toISOString() });
  await owner.client.rpc("save_approval_rule", { ws, rule: null as never, rule_name: "Prices", rule_enabled: true, conditions: { signals: ["price"] }, roles: ["owner"] });
  // A 1x1 PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const upload = await db.storage.from("assets").upload(`${ws}/probe/dot.png`, new Blob([png], { type: "image/png" }));
  if (upload.error) throw upload.error;
  return { ws, campaign };
}

const access = async (client: Db, ws: string) => (await client.rpc("my_access", { ws })).data as { ok: boolean; reason?: string; role?: string };
const files = async (client: Db, ws: string) => (await client.storage.from("assets").list(`${ws}/probe`)).data?.length ?? 0;
async function events(ws: string) {
  const { data } = await db.from("security_events").select("actor_id, kind, reason").eq("workspace_id", ws).order("first_seen");
  return data ?? [];
}

describe("suspending a member", () => {
  it("cuts them off from every table and file at once, until an owner reinstates them and they sign in again", async () => {
    const { ws } = await stocked("Suspend");
    const before = await visible(editor.client);
    expect(before.workspaces).toBe(1);
    expect(before.post_variants).toBe(1);
    expect(before.approval_rules).toBe(1);
    expect(await files(editor.client, ws)).toBe(1);

    const member = await memberId(ws, editor);
    expect((await owner.client.rpc("suspend_member", { member, reason: "Left the agency", scheduled: "keep", accounts: "keep" })).data).toMatchObject({ ok: true });

    const after = await visible(editor.client);
    expect(Object.entries(after).filter(([, count]) => count > 0)).toEqual([]);
    expect(await files(editor.client, ws)).toBe(0);
    expect((await editor.client.storage.from("assets").createSignedUrl(`${ws}/probe/dot.png`, 60)).data).toBeNull();
    expect((await editor.client.rpc("list_workspace_members", { ws })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("transition_post", { post: "00000000-0000-0000-0000-000000000000", to_status: "in_review" })).error?.code).toBe(DENIED);
    // The app learns why, and the attempt is logged for the owners.
    expect(await access(editor.client, ws)).toEqual({ ok: false, reason: "suspended" });
    expect(await events(ws)).toContainEqual({ actor_id: editor.id, kind: "member_suspended", reason: "suspended" });
    // Owners see who is suspended and why; the reason is theirs alone.
    const listed = (await owner.client.rpc("list_workspace_members", { ws })).data!.find((row) => row.user_id === editor.id)!;
    expect(listed).toMatchObject({ status: "suspended", suspended_reason: "Left the agency" });

    expect((await owner.client.rpc("reinstate_member", { member })).data).toEqual({ ok: true });
    // Their old session stays ended: they sign in again to come back.
    expect(await access(editor.client, ws)).toEqual({ ok: false, reason: "session_ended" });
    expect(total(await visible(editor.client))).toBe(0);
    const fresh = await signInAgain(editor);
    expect(await access(fresh, ws)).toEqual({ ok: true, role: "editor" });
    expect((await visible(fresh)).post_variants).toBe(1);
    editor.client = fresh;

    const { data: audit } = await db.from("audit_log").select("action").eq("entity_id", member).order("created_at");
    expect(audit?.map((row) => row.action)).toEqual(["member.suspended", "member.reinstated"]);
  }, 60_000);

  it("is for owners, never of your own membership, and a refusal is logged", async () => {
    const { ws } = await stocked("Refusals");
    await addMember(owner, ws, reviewer, "reviewer");
    const ownerMember = await memberId(ws, owner);
    expect((await editor.client.rpc("suspend_member", { member: ownerMember, reason: "", scheduled: "keep", accounts: "keep" })).data).toEqual({ ok: false, denied: "not_owner" });
    expect((await reviewer.client.rpc("end_member_sessions", { member: ownerMember })).data).toEqual({ ok: false, denied: "not_owner" });
    expect((await owner.client.rpc("suspend_member", { member: ownerMember, reason: "", scheduled: "keep", accounts: "keep" })).error?.message).toBe("own_membership");
    expect((await owner.client.rpc("end_member_sessions", { member: ownerMember })).error?.message).toBe("own_membership");
    expect((await owner.client.rpc("suspend_member", { member: await memberId(ws, editor), reason: "", scheduled: "maybe", accounts: "keep" })).error?.message).toBe("invalid_input");
    expect((await events(ws)).map((event) => [event.actor_id, event.reason])).toEqual([
      [editor.id, "not_owner"],
      [reviewer.id, "not_owner"],
    ]);
    expect((await access(owner.client, ws)).ok).toBe(true);
  });

  it("cancels the posts they scheduled and disconnects the accounts they connected, when the owner says so", async () => {
    const ws = await createWorkspace(owner, "Wind down");
    await addMember(owner, ws, coOwner, "owner");
    await addMember(owner, ws, editor, "editor");
    const connect = (user: TestUser, external: string) =>
      user.client.rpc("connect_social_account", {
        ws,
        account_provider: "bluesky",
        account_external_id: external,
        account_display_name: external,
        account_handle: `${external}.example.test`,
        access_enc: encrypt("access-token"),
        refresh_enc: encrypt("refresh-token"),
        access_expires: new Date(Date.now() + 3_600_000).toISOString(),
        refresh_expires: null as unknown as string,
        account_scopes: [],
        account_meta: {},
      });
    const theirs = (await connect(coOwner, "did:plc:theirs")).data as unknown as string;
    const ours = (await connect(owner, "did:plc:ours")).data as unknown as string;
    const campaign = (
      await db
        .from("campaigns")
        .insert({ workspace_id: ws, name: "Wind down", audience: "All", objective: "promotion", languages: ["en"], channels: ["bluesky"], desired_action: "learn_more", status: "ready" })
        .select("id")
        .single()
    ).data!.id;
    const post = (
      await db
        .from("post_variants")
        .insert({ workspace_id: ws, campaign_id: campaign, channel: "bluesky", language: "en", headline: "Spring", caption: "Sale.", cta: "Shop", slides: [], checked_at: new Date().toISOString() })
        .select("id")
        .single()
    ).data!.id;
    await editor.client.rpc("transition_post", { post, to_status: "in_review" });
    const version = ((await owner.client.rpc("transition_post", { post, to_status: "approved" })).data as { version_id: string }).version_id;
    await db.from("rendered_assets").insert({ workspace_id: ws, post_version_id: version, channel: "bluesky", slide_index: 0, ratio: "1:1", width: 1080, height: 1080, storage_path: `${ws}/${version}/0-1x1.jpg` });
    const scheduled = (await editor.client.rpc("schedule_post", { post, account: ours, publish_at: new Date(Date.now() + 3_600_000).toISOString(), ai_label: false })).data as unknown as string;
    expect(scheduled).toBeTruthy();

    const editorMember = await memberId(ws, editor);
    const footprint = (await owner.client.rpc("member_footprint", { member: editorMember })).data as { scheduled: { id: string }[]; accounts: unknown[] };
    expect(footprint.scheduled.map((row) => row.id)).toEqual([scheduled]);
    expect(footprint.accounts).toEqual([]);
    expect((await editor.client.rpc("member_footprint", { member: editorMember })).error?.code).toBe(DENIED);

    expect((await owner.client.rpc("suspend_member", { member: editorMember, reason: "", scheduled: "cancel", accounts: "keep" })).data).toEqual({
      ok: true,
      cancelled: 1,
      cancelled_on_accounts: 0,
      disconnected: 0,
      busy_accounts: [],
      invitations_withdrawn: 0,
    });
    expect((await db.from("scheduled_posts").select("status").eq("id", scheduled).single()).data?.status).toBe("cancelled");

    const coOwnerMember = await memberId(ws, coOwner);
    expect(((await owner.client.rpc("member_footprint", { member: coOwnerMember })).data as { accounts: { id: string; waiting: number }[] }).accounts).toEqual([
      expect.objectContaining({ id: theirs, waiting: 0 }),
    ]);
    expect((await owner.client.rpc("remove_member", { member: coOwnerMember, scheduled: "keep", accounts: "disconnect" })).data).toMatchObject({ ok: true, disconnected: 1 });
    const statuses = (await db.from("social_accounts").select("id, status").eq("workspace_id", ws)).data ?? [];
    expect(Object.fromEntries(statuses.map((row) => [row.id, row.status]))).toEqual({ [theirs]: "disconnected", [ours]: "active" });
  });
});

describe("what suspension cannot leave open", () => {
  it("withdraws the invitations they sent, and an invitation from an owner no longer active does not work", async () => {
    const ws = await createWorkspace(owner, "Invitations");
    await addMember(owner, ws, coOwner, "owner");
    const sent = await coOwner.client.rpc("invite_member", { ws, invitee_email: reviewer.email, invitee_role: "owner" });
    expect(sent.error).toBeNull();
    const token = sent.data![0]!.token;
    const coOwnerMember = await memberId(ws, coOwner);
    expect(((await owner.client.rpc("member_footprint", { member: coOwnerMember })).data as { invitations: number }).invitations).toBe(1);
    expect((await owner.client.rpc("suspend_member", { member: coOwnerMember, reason: "", scheduled: "keep", accounts: "keep" })).data).toMatchObject({
      ok: true,
      invitations_withdrawn: 1,
    });
    expect((await reviewer.client.rpc("accept_invitation", { invite_token: token })).error?.message).toBe("invalid_invitation");

    // An invitation that outlived its sender's standing (demoted here) does not work either.
    const ws2 = await createWorkspace(owner, "Invitations 2");
    await addMember(owner, ws2, coOwner, "owner");
    const second = (await coOwner.client.rpc("invite_member", { ws: ws2, invitee_email: reviewer.email, invitee_role: "editor" })).data![0]!.token;
    await owner.client.rpc("change_member_role", { member: await memberId(ws2, coOwner), new_role: "editor" });
    expect((await reviewer.client.rpc("accept_invitation", { invite_token: second })).error?.message).toBe("invalid_invitation");
  });

  it("keeps sessions opened while suspended shut after reinstating, and hides why from other members", async () => {
    const { ws } = await stocked("Reinstate");
    await addMember(owner, ws, reviewer, "reviewer");
    const member = await memberId(ws, editor);
    await owner.client.rpc("suspend_member", { member, reason: "Under review", scheduled: "keep", accounts: "keep" });
    // Signed in again while suspended, for another workspace say.
    const during = await signInAgain(editor);
    await owner.client.rpc("reinstate_member", { member });
    expect(await access(during, ws)).toEqual({ ok: false, reason: "session_ended" });
    editor.client = await signInAgain(editor);
    expect((await access(editor.client, ws)).ok).toBe(true);

    await owner.client.rpc("suspend_member", { member, reason: "Second look", scheduled: "keep", accounts: "keep" });
    const direct = await reviewer.client.from("workspace_members").select("suspended_reason").eq("workspace_id", ws);
    expect(direct.error?.code).toBe(DENIED);
    const listed = (await reviewer.client.rpc("list_workspace_members", { ws })).data!.find((row) => row.user_id === editor.id)!;
    expect(listed).toMatchObject({ status: "suspended", suspended_reason: null });
    expect((await reviewer.client.from("workspace_members").select("user_id, status").eq("workspace_id", ws)).data).toContainEqual({ user_id: editor.id, status: "suspended" });
    await owner.client.rpc("reinstate_member", { member });
    editor.client = await signInAgain(editor);
  });

  it("cannot be undone by the person being suspended", async () => {
    const ws = await createWorkspace(owner, "Self");
    await addMember(owner, ws, coOwner, "owner");
    expect((await coOwner.client.rpc("reinstate_member", { member: await memberId(ws, coOwner) })).error?.message).toBe("own_membership");
  });
});

describe("suspended members count for nothing", () => {
  it("not as an owner who could keep the workspace running", async () => {
    const ws = await createWorkspace(owner, "Owners");
    await addMember(owner, ws, coOwner, "owner");
    await owner.client.rpc("suspend_member", { member: await memberId(ws, coOwner), reason: "", scheduled: "keep", accounts: "keep" });
    const own = await memberId(ws, owner);
    expect((await owner.client.rpc("change_member_role", { member: own, new_role: "editor" })).error?.message).toBe("last_owner");
    expect((await owner.client.rpc("remove_member", { member: own, scheduled: "keep", accounts: "keep" })).error?.message).toBe("last_owner");
  });

  it("not as an approver, nor as a second member", async () => {
    // Owner and a suspended reviewer: the owner approves their own post, as nobody else can.
    const ws = await createWorkspace(owner, "Approvers");
    await addMember(owner, ws, reviewer, "reviewer");
    await addMember(owner, ws, editor, "editor");
    await owner.client.rpc("suspend_member", { member: await memberId(ws, reviewer), reason: "", scheduled: "keep", accounts: "keep" });
    const campaign = (
      await db
        .from("campaigns")
        .insert({ workspace_id: ws, name: "A", audience: "All", objective: "promotion", languages: ["en"], channels: ["bluesky", "instagram"], desired_action: "learn_more", status: "ready" })
        .select("id")
        .single()
    ).data!.id;
    const [first, second] = (
      await db
        .from("post_variants")
        .insert((["bluesky", "instagram"] as const).map((channel) => ({ workspace_id: ws, campaign_id: campaign, channel, language: "en", headline: "H", caption: "C", cta: "Go", slides: [], checked_at: new Date().toISOString() })))
        .select("id")
    ).data!.map((row) => row.id) as [string, string];
    await owner.client.rpc("transition_post", { post: first, to_status: "in_review" });
    expect((await db.from("notifications").select("user_id").eq("post_variant_id", first)).data).toEqual([]);
    expect((await owner.client.rpc("transition_post", { post: first, to_status: "approved" })).data).toMatchObject({ ok: true });

    // With the editor suspended too, the owner is the only member, and approves directly.
    await owner.client.rpc("suspend_member", { member: await memberId(ws, editor), reason: "", scheduled: "keep", accounts: "keep" });
    expect((await owner.client.rpc("transition_post", { post: second, to_status: "approved" })).data).toMatchObject({ ok: true });
  });
});

describe("sessions", () => {
  it("one ended from another device stops working at once, though its token has not expired", async () => {
    const { ws } = await stocked("Sessions");
    const laptop = await signInAgain(owner);
    const phone = await signInAgain(owner);
    expect((await visible(phone)).workspaces).toBeGreaterThan(0);

    const mine = (await laptop.rpc("my_sessions")).data!;
    const phoneSession = await sessionOf(phone);
    expect(mine.filter((row) => row.current).map((row) => row.id)).toEqual([await sessionOf(laptop)]);
    expect(mine.map((row) => row.id)).toContain(phoneSession);

    expect((await laptop.rpc("end_my_session", { session: phoneSession })).data).toBe(true);
    expect(total(await visible(phone))).toBe(0);
    expect(await access(phone, ws)).toEqual({ ok: false, reason: "session_missing" });
    expect((await phone.rpc("my_sessions")).data).toEqual([]);
    // Nor can it act as the person outside a workspace.
    expect((await phone.rpc("create_workspace", { workspace_name: "From a lost laptop" })).error?.code).toBe(DENIED);
    expect((await phone.rpc("ensure_workspace", { default_name: "From a lost laptop" })).error?.code).toBe(DENIED);
    expect((await phone.rpc("get_invitation", { invite_token: "0".repeat(64) })).data ?? []).toEqual([]);
    expect((await phone.rpc("accept_invitation", { invite_token: "0".repeat(64) })).error?.code).toBe(DENIED);
    expect((await phone.rpc("mark_notifications_read", { ws, ids: null as never })).error).toBeNull();
    // It still finds a workspace to explain itself in, which then asks it to sign in again.
    expect((await phone.rpc("first_membership")).data).toEqual(expect.any(String));
    expect((await laptop.rpc("my_access", { ws })).data).toMatchObject({ ok: true });
    // Someone else's session is not yours to end.
    expect((await editor.client.rpc("end_my_session", { session: await sessionOf(laptop) })).data).toBe(false);
  });

  it("ended by an owner reach nothing in that workspace, and only there", async () => {
    const { ws } = await stocked("Ended");
    const other = await createWorkspace(editor, "Editor's own");
    await owner.client.rpc("end_member_sessions", { member: await memberId(ws, editor) });
    expect(await access(editor.client, ws)).toEqual({ ok: false, reason: "session_ended" });
    expect(await access(editor.client, other)).toEqual({ ok: true, role: "owner" });
    const seen = (await editor.client.from("workspaces").select("id")).data?.map((row) => row.id) ?? [];
    expect(seen).toContain(other);
    expect(seen).not.toContain(ws);
    expect(await events(ws)).toContainEqual({ actor_id: editor.id, kind: "session_ended", reason: "session_ended" });
    editor.client = await signInAgain(editor);
    expect(await access(editor.client, ws)).toEqual({ ok: true, role: "editor" });
  });

  it("a token without a live session is refused, even one naming a real session of someone else", async () => {
    const { ws } = await stocked("Forged");
    const ownerSession = await sessionOf(owner.client);
    await inRolledBackTransaction(async (pg) => {
      await pg.query("set local role authenticated");
      const asEditor = async (session: string | null) => {
        await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: editor.id, role: "authenticated", ...(session ? { session_id: session } : {}) })]);
        return (await pg.query<{ count: string }>("select count(*) from public.workspaces where id = $1", [ws])).rows[0]!.count;
      };
      expect(await asEditor(null)).toBe("0");
      expect(await asEditor("not-a-uuid")).toBe("0");
      expect(await asEditor(ownerSession)).toBe("0");
      expect(await asEditor(await sessionOf(editor.client))).toBe("1");
    });
  });
});
