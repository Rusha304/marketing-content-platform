import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonClient, createUser, serviceClient } from "./clients";

const PERMISSION_DENIED = "42501";

describe("workspaces grants before membership exists", () => {
  const service = serviceClient();
  let workspaceId: string;
  let user: Awaited<ReturnType<typeof createUser>>;

  beforeAll(async () => {
    const inserted = await service
      .from("workspaces")
      .insert({ name: "Private workspace" })
      .select("id")
      .single();
    if (inserted.error) throw inserted.error;
    workspaceId = inserted.data.id;
    user = await createUser();
  });

  afterAll(async () => {
    if (workspaceId) {
      await service.from("workspaces").delete().eq("id", workspaceId);
    }
    if (user) await service.auth.admin.deleteUser(user.id);
  });

  const callers = {
    "a signed-out visitor": () => anonClient(),
    "a signed-in user": () => user.client,
  };

  describe.each(Object.entries(callers))("%s", (_label, client) => {
    it("cannot read", async () => {
      const { data, error } = await client().from("workspaces").select("id");
      expect(data).toBeNull();
      expect(error?.code).toBe(PERMISSION_DENIED);
    });

    it("cannot insert", async () => {
      const { error } = await client()
        .from("workspaces")
        .insert({ name: "Intruder" });
      expect(error?.code).toBe(PERMISSION_DENIED);
    });

    it("cannot update", async () => {
      const { error } = await client()
        .from("workspaces")
        .update({ name: "Renamed" })
        .eq("id", workspaceId);
      expect(error?.code).toBe(PERMISSION_DENIED);
    });

    it("cannot delete", async () => {
      const { error } = await client()
        .from("workspaces")
        .delete()
        .eq("id", workspaceId);
      expect(error?.code).toBe(PERMISSION_DENIED);
    });
  });

  it("leaves the row untouched", async () => {
    const { data } = await service
      .from("workspaces")
      .select("name")
      .eq("id", workspaceId)
      .single();
    expect(data?.name).toBe("Private workspace");
  });
});

describe("schema_ready", () => {
  it("answers signed-out visitors without exposing rows", async () => {
    const { data, error } = await anonClient().rpc("schema_ready");
    expect(error).toBeNull();
    expect(data).toBe(true);
  });
});
