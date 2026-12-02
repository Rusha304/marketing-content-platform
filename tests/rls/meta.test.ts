import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processMetaRevocations } from "@/lib/jobs/meta";
import { encrypt } from "@/lib/security/crypto";
import { anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Meta's deauthorize and data deletion callbacks: anyone may leave a request,
// nobody but the job runner reads them, and only a properly signed one
// disconnects anything. A test-only app secret, set before settings are read.
const SECRET = "test-meta-secret";
process.env.META_APP_SECRET = SECRET;

const db = serviceClient();
let owner: TestUser;
beforeAll(async () => {
  owner = await createUser("meta-owner");
});
afterAll(deleteCreatedUsers);

const sign = (userId: string, secret = SECRET) => {
  const body = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: userId, issued_at: 1 })).toString("base64url");
  return `${createHmac("sha256", secret).update(body).digest("base64url")}.${body}`;
};

describe("Meta's removal requests", () => {
  it("are queued by anyone, read by nobody, and disconnect only when Meta signed them", async () => {
    const ws = await createWorkspace(owner, "Meta queue");
    const connect = (external: string) =>
      owner.client.rpc("connect_social_account", {
        ws,
        account_provider: "instagram",
        account_external_id: external,
        account_display_name: "Bakery",
        account_handle: "bakery",
        access_enc: encrypt("token"),
        refresh_enc: null as unknown as string,
        access_expires: null as unknown as string,
        refresh_expires: null as unknown as string,
        account_scopes: [],
        account_meta: {},
      });
    const signedAccount = (await connect("17841400000000011")).data!;
    const forgedAccount = (await connect("17841400000000012")).data!;

    const anon = anonClient();
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("17841400000000011") })).error).toBeNull();
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("17841400000000012", "not-the-secret") })).error).toBeNull();
    expect((await anon.from("meta_revocations").select("id")).error).not.toBeNull();
    expect((await owner.client.from("meta_revocations").select("id")).data ?? []).toEqual([]);

    await processMetaRevocations(db);
    const { data } = await db.from("social_accounts").select("id, status").in("id", [signedAccount, forgedAccount]).order("external_id");
    expect(data).toEqual([
      { id: signedAccount, status: "disconnected" },
      { id: forgedAccount, status: "active" },
    ]);
    const { count } = await db.from("meta_revocations").select("id", { count: "exact", head: true }).is("processed_at", null);
    expect(count).toBe(0);
  });
});
