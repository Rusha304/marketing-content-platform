import { afterAll, describe, expect, it } from "vitest";
import { keepWorkspacesWithRealAccounts } from "../../scripts/seed/demo-helpers";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient } from "./clients";

// Re-seeding the demo must never delete a workspace that holds a real
// connected account, such as the owner's own Bluesky.

const db = serviceClient();
afterAll(deleteCreatedUsers);

async function account(ws: string, user: string, meta: Record<string, unknown>, external: string) {
  const { error } = await db.from("social_accounts").insert({
    workspace_id: ws,
    provider: "bluesky",
    external_id: external,
    display_name: external,
    handle: `${external}.example.test`,
    status: "active",
    meta: meta as never,
    connected_by: user,
    scopes: [],
  });
  if (error) throw error;
}

describe("the demo seed", () => {
  it("keeps and renames a workspace with a real account, and lets mock-only ones go", async () => {
    const owner = await createUser("seed-owner");
    const [mockOnly, real] = await Promise.all([createWorkspace(owner, "Mock only"), createWorkspace(owner, "Harbor Bakery (demo)")]);
    await account(mockOnly, owner.id, { mock: true }, "did:plc:mock-seed");
    await account(real, owner.id, { pds: "https://example.test" }, "did:plc:real-seed");
    expect(await keepWorkspacesWithRealAccounts(db, [mockOnly, real])).toEqual([real]);
    expect((await db.from("workspaces").select("name").eq("id", real).single()).data?.name).toBe("Harbor Bakery (demo) (previous)");
    // Run again: still kept, not renamed twice.
    expect(await keepWorkspacesWithRealAccounts(db, [real])).toEqual([real]);
    expect((await db.from("workspaces").select("name").eq("id", real).single()).data?.name).toBe("Harbor Bakery (demo) (previous)");
    // A disconnected real account no longer needs keeping.
    await db.from("social_accounts").update({ status: "disconnected" }).eq("workspace_id", real);
    expect(await keepWorkspacesWithRealAccounts(db, [real])).toEqual([]);
  });
});
