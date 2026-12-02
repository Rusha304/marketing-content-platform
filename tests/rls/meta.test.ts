import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { processMetaRevocations } from "@/lib/jobs/meta";
import { encrypt } from "@/lib/security/crypto";
import { anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";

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

// Each run signs fresh requests: the queue takes a given request once.
const issuedAt = Math.floor(Date.now() / 1000);
const sign = (userId: string, secret = SECRET) => {
  const body = Buffer.from(JSON.stringify({ algorithm: "HMAC-SHA256", user_id: userId, issued_at: issuedAt })).toString("base64url");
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
    // The server passes the cron secret; a database without one in Vault takes any caller.
    const key = process.env.CRON_SECRET ?? "";
    const signed = sign("17841400000000011");
    expect((await anon.rpc("receive_meta_revocation", { signed, key })).data).toBe(true);
    // The same request again is accepted but queued once.
    expect((await anon.rpc("receive_meta_revocation", { signed, key })).data).toBe(true);
    expect((await db.from("meta_revocations").select("id").eq("signed_request", signed)).data).toHaveLength(1);
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("17841400000000012", "not-the-secret"), key })).data).toBe(true);
    expect((await anon.rpc("receive_meta_revocation", { signed: "short", key })).data).toBe(false);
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
    // The forged one is gone; the genuine one is kept for the record.
    expect((await db.from("meta_revocations").select("id").eq("signed_request", signed).not("processed_at", "is", null)).data).toHaveLength(1);
    expect((await db.from("meta_revocations").select("id").eq("signed_request", sign("17841400000000012", "not-the-secret"))).data).toEqual([]);
  });

  it("asking for deletion also wipes the account's names and Meta ids, even after the app was already removed", async () => {
    const ws = await createWorkspace(owner, "Meta deletion");
    const connect = (provider: "facebook" | "instagram", external: string, meta: Record<string, string>) =>
      owner.client.rpc("connect_social_account", {
        ws,
        account_provider: provider,
        account_external_id: external,
        account_display_name: "Harbor Bakery",
        account_handle: "harborbakery",
        access_enc: encrypt("token"),
        refresh_enc: null as unknown as string,
        access_expires: null as unknown as string,
        refresh_expires: null as unknown as string,
        account_scopes: [],
        account_meta: meta,
      });
    const page = (await connect("facebook", "444", { pageId: "444", userId: "9100" })).data!;
    const kept = (await connect("facebook", "555", { pageId: "555", userId: "9200" })).data!;
    const key = process.env.CRON_SECRET ?? "";
    const anon = anonClient();
    // First the person removes the app: the Page is disconnected but keeps its name.
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("9100"), key, request_kind: "deauthorize" })).data).toBe(true);
    await processMetaRevocations(db);
    expect((await db.from("social_accounts").select("status, display_name").eq("id", page).single()).data).toEqual({ status: "disconnected", display_name: "Harbor Bakery" });
    // Then asks Meta to delete their data: what identifies them goes too. The same signed request
    // arriving at the deletion callback is queued again, this time as a deletion.
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("9100"), key, request_kind: "deletion" })).data).toBe(true);
    await processMetaRevocations(db);
    const { data } = await db.from("social_accounts").select("id, status, display_name, handle, meta, external_id").in("id", [page, kept]).order("display_name");
    expect(data).toEqual([
      { id: page, status: "disconnected", display_name: "", handle: null, meta: {}, external_id: `removed:${page}` },
      { id: kept, status: "active", display_name: "Harbor Bakery", handle: "harborbakery", meta: { pageId: "555", userId: "9200" }, external_id: "555" },
    ]);
    // Anything but the two kinds is refused.
    expect((await anon.rpc("receive_meta_revocation", { signed: sign("9300"), key, request_kind: "everything" })).data).toBe(false);
  });

  it("are refused without the server's key once the database holds the cron secret, as a deployed one does", () =>
    inRolledBackTransaction(async (pg) => {
      const key = "test-cron-secret-for-the-meta-queue-0123456789";
      const { rows } = await pg.query<{ id: string }>("select id from vault.secrets where name = 'cron_secret'");
      if (rows[0]) await pg.query("select vault.update_secret($1, $2)", [rows[0].id, key]);
      else await pg.query("select vault.create_secret($1, 'cron_secret')", [key]);
      const queue = async (withKey: string) =>
        (await pg.query<{ queued: boolean }>("select public.receive_meta_revocation($1, $2) as queued", [sign("17841400000000013"), withKey])).rows[0]?.queued;
      expect(await queue("not-the-key")).toBe(false);
      expect(await queue("")).toBe(false);
      expect(await queue(key)).toBe(true);
    }));
});
