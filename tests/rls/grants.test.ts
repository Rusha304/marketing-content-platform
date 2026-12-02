import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  anonClient,
  createUser,
  createWorkspace,
  deleteCreatedUsers,
  type TestUser,
} from "./clients";

const PERMISSION_DENIED = "42501";
const TABLES = [
  "workspaces",
  "workspace_members",
  "workspace_invitations",
  "audit_log",
] as const;

describe("a signed-out visitor", () => {
  let owner: TestUser;
  let ws: string;

  beforeAll(async () => {
    owner = await createUser("owner");
    ws = await createWorkspace(owner);
  });

  afterAll(deleteCreatedUsers);

  it.each(TABLES)("cannot read %s", async (table) => {
    const { data, error } = await anonClient().from(table).select("id");
    expect(data).toBeNull();
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it.each(TABLES)("cannot delete from %s", async (table) => {
    const { error } = await anonClient().from(table).delete().eq("id", ws);
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it("cannot create a workspace directly", async () => {
    const { error } = await anonClient()
      .from("workspaces")
      .insert({ name: "Intruder" });
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it.each([
    ["create_workspace", { workspace_name: "Intruder" }],
    ["ensure_workspace", { default_name: "Intruder" }],
    ["accept_invitation", { invite_token: "x" }],
    ["get_invitation", { invite_token: "x" }],
  ] as const)("cannot call %s", async (fn, args) => {
    const { error } = await anonClient().rpc(fn, args as never);
    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  it("can still ask whether the schema is ready", async () => {
    const { data, error } = await anonClient().rpc("schema_ready");
    expect(error).toBeNull();
    expect(data).toBe(true);
  });
});
