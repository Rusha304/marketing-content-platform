import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  createUser,
  createWorkspace,
  deleteCreatedUsers,
  invite,
  memberId,
  serviceClient,
  type TestUser,
} from "./clients";

const PERMISSION_DENIED = "42501";

let alice: TestUser; // owner of A
let bob: TestUser; // owner of B, no access to A
let editor: TestUser; // editor in A
let reviewer: TestUser; // reviewer in A
let a: string;
let b: string;
let pendingInvite: string;

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("alice"),
    createUser("bob"),
    createUser("editor"),
    createUser("reviewer"),
  ]);
  a = await createWorkspace(alice, "Workspace A");
  b = await createWorkspace(bob, "Workspace B");
  await addMember(alice, a, editor, "editor");
  await addMember(alice, a, reviewer, "reviewer");
  pendingInvite = (await invite(alice, a, "pending@example.test", "editor"))
    .invitation_id;
});

afterAll(deleteCreatedUsers);

describe("user B in workspace A", () => {
  it("sees none of A's rows in any table", async () => {
    const reads = await Promise.all([
      bob.client.from("workspaces").select("id").eq("id", a),
      bob.client.from("workspace_members").select("id").eq("workspace_id", a),
      bob.client
        .from("workspace_invitations")
        .select("id")
        .eq("workspace_id", a),
      bob.client.from("audit_log").select("id").eq("workspace_id", a),
    ]);
    for (const { data, error } of reads) {
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
  });

  it("still sees their own workspace", async () => {
    const { data } = await bob.client.from("workspaces").select("id");
    expect(data).toEqual([{ id: b }]);
  });

  it("cannot rename A", async () => {
    const { data } = await bob.client
      .from("workspaces")
      .update({ name: "Taken" })
      .eq("id", a)
      .select("id");
    expect(data).toEqual([]);
    const { data: row } = await serviceClient()
      .from("workspaces")
      .select("name")
      .eq("id", a)
      .single();
    expect(row?.name).toBe("Workspace A");
  });

  it("cannot write to A's tables directly", async () => {
    const writes = await Promise.all([
      bob.client.from("workspaces").delete().eq("id", a),
      bob.client
        .from("workspace_members")
        .insert({ workspace_id: a, user_id: bob.id, role: "owner" }),
      bob.client.from("workspace_members").delete().eq("workspace_id", a),
      bob.client.from("workspace_invitations").delete().eq("workspace_id", a),
      bob.client.from("audit_log").insert({
        workspace_id: a,
        action: "x",
        entity: "x",
      }),
    ]);
    for (const { error } of writes) expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it("cannot manage A's members through the functions", async () => {
    const aliceMember = await memberId(a, alice);
    const calls = await Promise.all([
      bob.client.rpc("list_workspace_members", { ws: a }),
      bob.client.rpc("invite_member", {
        ws: a,
        invitee_email: bob.email,
        invitee_role: "owner",
      }),
      bob.client.rpc("change_member_role", {
        member: aliceMember,
        new_role: "reviewer",
      }),
      bob.client.rpc("remove_member", { member: aliceMember, scheduled: "keep", accounts: "keep" }),
      bob.client.rpc("revoke_invitation", { invitation: pendingInvite }),
    ]);
    for (const { error } of calls) expect(error?.code).toBe(PERMISSION_DENIED);
    expect(await memberId(a, alice)).toBe(aliceMember);
  });
});

describe.each([
  ["an editor", () => editor],
  ["a reviewer", () => reviewer],
])("%s in workspace A", (_label, who) => {
  it("can read the workspace and its member list", async () => {
    const { data: workspace } = await who()
      .client.from("workspaces")
      .select("name")
      .eq("id", a)
      .single();
    expect(workspace?.name).toBe("Workspace A");

    const { data: members, error } = await who().client.rpc(
      "list_workspace_members",
      { ws: a },
    );
    expect(error).toBeNull();
    expect(members?.map((m) => m.email).sort()).toEqual(
      [alice.email, editor.email, reviewer.email].sort(),
    );
  });

  it("cannot see invitations or the audit log", async () => {
    const [invites, audit] = await Promise.all([
      who().client.from("workspace_invitations").select("id"),
      who().client.from("audit_log").select("id"),
    ]);
    expect(invites.data).toEqual([]);
    expect(audit.data).toEqual([]);
  });

  it("cannot manage members, including promoting themselves", async () => {
    const own = await memberId(a, who());
    const aliceMember = await memberId(a, alice);
    const calls = await Promise.all([
      who().client.rpc("invite_member", {
        ws: a,
        invitee_email: "someone@example.test",
        invitee_role: "editor",
      }),
      who().client.rpc("revoke_invitation", { invitation: pendingInvite }),
    ]);
    for (const { error } of calls) expect(error?.code).toBe(PERMISSION_DENIED);
    // Member changes are refused as a logged result rather than an error.
    const refused = await Promise.all([
      who().client.rpc("change_member_role", { member: own, new_role: "owner" }),
      who().client.rpc("change_member_role", { member: aliceMember, new_role: "reviewer" }),
      who().client.rpc("remove_member", { member: aliceMember, scheduled: "keep", accounts: "keep" }),
      who().client.rpc("suspend_member", { member: aliceMember, reason: "", scheduled: "keep", accounts: "keep" }),
      who().client.rpc("end_member_sessions", { member: aliceMember }),
      who().client.rpc("reinstate_member", { member: aliceMember }),
    ]);
    for (const { data, error } of refused) {
      expect(error).toBeNull();
      expect(data).toEqual({ ok: false, denied: "not_owner" });
    }
    const roles = await serviceClient().from("workspace_members").select("user_id, role, status").eq("workspace_id", a).in("user_id", [alice.id, who().id]);
    expect(roles.data?.find((row) => row.user_id === alice.id)).toMatchObject({ role: "owner", status: "active" });
    expect(roles.data?.find((row) => row.user_id === who().id)?.role).not.toBe("owner");
  });

  it("cannot change membership rows directly", async () => {
    const writes = await Promise.all([
      who()
        .client.from("workspace_members")
        .update({ role: "owner" })
        .eq("user_id", who().id),
      who()
        .client.from("workspace_members")
        .insert({ workspace_id: a, user_id: bob.id, role: "editor" }),
      who().client.from("workspace_members").delete().eq("workspace_id", a),
    ]);
    for (const { error } of writes) expect(error?.code).toBe(PERMISSION_DENIED);

    const { data } = await serviceClient()
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", a)
      .eq("user_id", who().id)
      .single();
    expect(data?.role).not.toBe("owner");
  });

  it("cannot rename the workspace", async () => {
    const { data } = await who()
      .client.from("workspaces")
      .update({ name: "Renamed" })
      .eq("id", a)
      .select("id");
    expect(data).toEqual([]);
  });
});

describe("the owner of workspace A", () => {
  it("sees pending invitations but never their token hash", async () => {
    const { data } = await alice.client
      .from("workspace_invitations")
      .select("email, role")
      .eq("id", pendingInvite)
      .single();
    expect(data).toEqual({ email: "pending@example.test", role: "editor" });

    const hidden = await alice.client
      .from("workspace_invitations")
      .select("token_hash");
    expect(hidden.error?.code).toBe(PERMISSION_DENIED);
  });

  it("changes a role and removes a member, with audit entries", async () => {
    const temp = await createUser("temp");
    await addMember(alice, a, temp, "reviewer");
    const member = await memberId(a, temp);

    const changed = await alice.client.rpc("change_member_role", {
      member,
      new_role: "editor",
    });
    expect(changed.error).toBeNull();
    expect(changed.data).toEqual({ ok: true });
    const removed = await alice.client.rpc("remove_member", { member, scheduled: "keep", accounts: "keep" });
    expect(removed.error).toBeNull();
    expect(removed.data).toMatchObject({ ok: true });

    const { data } = await alice.client
      .from("audit_log")
      .select("action, actor_id, data")
      .eq("entity_id", member)
      .order("created_at");
    expect(data).toEqual([
      {
        action: "member.role_changed",
        actor_id: alice.id,
        data: { from: "reviewer", to: "editor" },
      },
      {
        action: "member.removed",
        actor_id: alice.id,
        data: { user_id: temp.id, role: "editor", cancelled: 0, cancelled_on_accounts: 0, disconnected: 0, busy_accounts: [], invitations_withdrawn: 0 },
      },
    ]);
  });

  it.each([
    ["an unknown time zone", { timezone: "Not/AZone" }],
    ["something that is not a language tag", { default_language: "not a language" }],
    ["a blank name", { name: " \t " }],
    ["a time zone browsers cannot use", { timezone: "posix/Asia/Seoul" }],
  ])("cannot save %s, even through the API", async (_label, change) => {
    const { error } = await alice.client.from("workspaces").update(change).eq("id", a);
    expect(error?.code).toBe("23514");
  });

  it("accepts any language tag for posts, not only the interface languages", async () => {
    const { error } = await alice.client
      .from("workspaces")
      .update({ default_language: "pt-BR" })
      .eq("id", a);
    expect(error).toBeNull();
  });

  it("can save valid settings through the API", async () => {
    const { data, error } = await alice.client
      .from("workspaces")
      .update({ timezone: "Asia/Seoul", default_language: "ko" })
      .eq("id", a)
      .select("timezone, default_language");
    expect(error).toBeNull();
    expect(data).toEqual([{ timezone: "Asia/Seoul", default_language: "ko" }]);
  });

  it("cannot demote or remove the last owner", async () => {
    const own = await memberId(a, alice);
    const demote = await alice.client.rpc("change_member_role", {
      member: own,
      new_role: "editor",
    });
    expect(demote.error?.message).toBe("last_owner");
    const remove = await alice.client.rpc("remove_member", { member: own, scheduled: "keep", accounts: "keep" });
    expect(remove.error?.message).toBe("last_owner");
  });

  it("can hand over ownership once there is a second owner", async () => {
    const owner = await createUser("owner");
    const ws = await createWorkspace(owner);
    const second = await createUser("second");
    await addMember(owner, ws, second, "owner");

    const own = await memberId(ws, owner);
    const { error } = await owner.client.rpc("change_member_role", {
      member: own,
      new_role: "editor",
    });
    expect(error).toBeNull();
  });

  it("keeps one owner when two owners demote each other at once", async () => {
    const first = await createUser("first");
    const ws = await createWorkspace(first);
    const second = await createUser("second");
    await addMember(first, ws, second, "owner");

    const results = await Promise.all([
      first.client.rpc("change_member_role", {
        member: await memberId(ws, second),
        new_role: "editor",
      }),
      second.client.rpc("change_member_role", {
        member: await memberId(ws, first),
        new_role: "editor",
      }),
    ]);

    const { data } = await serviceClient()
      .from("workspace_members")
      .select("role")
      .eq("workspace_id", ws)
      .eq("role", "owner");
    expect(data).toHaveLength(1);
    // One goes through; the other is refused, either as the last owner or as no longer an owner.
    expect(results.filter((r) => r.error || !(r.data as { ok?: boolean } | null)?.ok).length).toBe(1);
  });
});

describe("invitations", () => {
  it("can only be accepted by the invited address", async () => {
    const intended = await createUser("intended");
    const other = await createUser("other");
    const { invitation_id, token } = await invite(alice, a, intended.email, "editor");

    const stolen = await other.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(stolen.error?.message).toBe("invalid_invitation");

    const accepted = await intended.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(accepted.data).toBe(a);

    const { data: audit } = await alice.client
      .from("audit_log")
      .select("action, actor_id, data")
      .eq("entity_id", invitation_id)
      .order("created_at");
    expect(audit).toEqual([
      {
        action: "member.invited",
        actor_id: alice.id,
        data: { email: intended.email, role: "editor" },
      },
      { action: "member.joined", actor_id: intended.id, data: { role: "editor" } },
    ]);
  });

  it("match the address case-insensitively", async () => {
    const user = await createUser("mixed");
    const { token } = await invite(alice, a, user.email.toUpperCase(), "editor");
    const { error } = await user.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(error).toBeNull();
  });

  it("work only once", async () => {
    const user = await createUser("once");
    const { token } = await invite(alice, a, user.email, "reviewer");
    await user.client.rpc("accept_invitation", { invite_token: token });
    const again = await user.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(again.error?.message).toBe("invalid_invitation");
  });

  it("stop working when they expire", async () => {
    const user = await createUser("late");
    const { invitation_id, token } = await invite(alice, a, user.email, "editor");
    await serviceClient()
      .from("workspace_invitations")
      .update({ expires_at: new Date(Date.now() - 1000).toISOString() })
      .eq("id", invitation_id);
    const { error } = await user.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(error?.message).toBe("invalid_invitation");
  });

  it("are replaced by a new invite to the same address", async () => {
    const user = await createUser("again");
    const first = await invite(alice, a, user.email, "editor");
    const second = await invite(alice, a, user.email, "reviewer");

    const old = await user.client.rpc("accept_invitation", {
      invite_token: first.token,
    });
    expect(old.error?.message).toBe("invalid_invitation");
    const current = await user.client.rpc("accept_invitation", {
      invite_token: second.token,
    });
    expect(current.error).toBeNull();
  });

  it("stop working when the owner revokes them", async () => {
    const user = await createUser("revoked");
    const { invitation_id, token } = await invite(alice, a, user.email, "editor");
    await alice.client.rpc("revoke_invitation", { invitation: invitation_id });
    const { error } = await user.client.rpc("accept_invitation", {
      invite_token: token,
    });
    expect(error?.message).toBe("invalid_invitation");

    const { data: audit } = await alice.client
      .from("audit_log")
      .select("action, actor_id, data")
      .eq("entity_id", invitation_id)
      .order("created_at");
    expect(audit).toEqual([
      {
        action: "member.invited",
        actor_id: alice.id,
        data: { email: user.email, role: "editor" },
      },
      { action: "invitation.revoked", actor_id: alice.id, data: { email: user.email } },
    ]);
  });

  it("are refused for someone who is already a member", async () => {
    const { error } = await alice.client.rpc("invite_member", {
      ws: a,
      invitee_email: editor.email,
      invitee_role: "owner",
    });
    expect(error?.message).toBe("already_member");
  });

  it("show the workspace name to the holder of the link", async () => {
    const user = await createUser("preview");
    const { token } = await invite(alice, a, user.email, "reviewer");
    const { data } = await user.client.rpc("get_invitation", {
      invite_token: token,
    });
    expect(data).toEqual([
      {
        workspace_name: "Workspace A",
        email: user.email,
        role: "reviewer",
        expired: false,
        accepted: false,
      },
    ]);
  });
});

describe("the first workspace", () => {
  it("is created once, even when two sign-ins race", async () => {
    const user = await createUser("new");
    const results = await Promise.all([
      user.client.rpc("ensure_workspace", { default_name: "Mine" }),
      user.client.rpc("ensure_workspace", { default_name: "Mine" }),
    ]);
    expect(results.map((r) => r.error)).toEqual([null, null]);
    expect(results[0]?.data).toBe(results[1]?.data);

    const { data } = await user.client.from("workspace_members").select("role");
    expect(data).toEqual([{ role: "owner" }]);
  });

  it("is not created for someone who joined through an invite", async () => {
    const user = await createUser("invited");
    await addMember(alice, a, user, "editor");
    const { data } = await user.client.rpc("ensure_workspace", {
      default_name: "Mine",
    });
    expect(data).toBe(a);
    const { data: memberships } = await user.client
      .from("workspace_members")
      .select("workspace_id")
      .eq("user_id", user.id);
    expect(memberships).toEqual([{ workspace_id: a }]);
  });
});
