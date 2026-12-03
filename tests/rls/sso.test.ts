import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { handlers } from "@/lib/jobs/handlers";
import { setIdpFetchForTests } from "@/lib/jobs/handlers/idp";
import type { Job } from "@/lib/jobs/runner";
import { encrypt } from "@/lib/security/crypto";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, sessionOf, signInAgain, type Db, type TestUser } from "./clients";

// Sign-in policies (Google or Microsoft required, a domain, a Microsoft
// tenant, signing in again after some hours) and the provider check that
// cuts someone off when Google, Microsoft or the demo provider says so.

const DENIED = "42501";
const db = serviceClient();
const LOCAL_DB = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let owner: TestUser;
let ana: TestUser;
let ben: TestUser;
let plain: TestUser;

/** Runs SQL outside any test transaction, for changes PostgREST requests must see. */
async function sql(query: string, values: unknown[] = []) {
  const client = new Client({ connectionString: LOCAL_DB });
  await client.connect();
  try {
    return await client.query(query, values);
  } finally {
    await client.end();
  }
}

/** Makes someone a demo identity and signs them in through it, as the demo provider does. */
async function viaDemo(user: TestUser, provider: "google" | "azure", domain: string | null, tenant: string | null = null): Promise<Db> {
  await db.from("demo_identities").upsert({ email: user.email.toLowerCase(), provider, name: user.email, hosted_domain: domain, tenant, disabled: false });
  const client = await signInAgain(user);
  const registered = await client.rpc("register_demo_session");
  expect(registered.data).toMatchObject({ ok: true, provider });
  return client;
}

const policy = (client: Db, ws: string, value: { sso?: boolean; providers?: string[]; domains?: string[]; tenants?: string[]; reauth?: number | null }) =>
  client.rpc("save_workspace_security", {
    ws,
    sso: value.sso ?? true,
    providers: value.providers ?? ["google", "azure"],
    domains: value.domains ?? [],
    tenants: value.tenants ?? [],
    reauth: (value.reauth ?? null) as number,
  });
const access = async (client: Db, ws: string) => (await client.rpc("my_access", { ws })).data as { ok: boolean; reason?: string; providers?: string[] };
const sees = async (client: Db, ws: string) => ((await client.from("workspaces").select("id").eq("id", ws)).data ?? []).length;

const TENANT = "11111111-2222-3333-4444-555555555555";

// The provider check needs app settings to ask Google; the requests go to a fake.
process.env.GOOGLE_OAUTH_CLIENT_ID ||= "test-client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET ||= "test-secret";

beforeAll(async () => {
  [owner, ana, ben, plain] = await Promise.all([createUser("sso-owner"), createUser("sso-ana"), createUser("sso-ben"), createUser("sso-plain")]);
});
afterEach(() => setIdpFetchForTests(undefined));
afterAll(async () => {
  await db.from("demo_identities").delete().in("email", [owner, ana, ben, plain].map((user) => user.email.toLowerCase()));
  await deleteCreatedUsers();
});

describe("recording how a session signed in", () => {
  it("never takes the provider from the caller: a password session is not an OAuth one", async () => {
    expect((await plain.client.rpc("register_session", { refresh_enc: "" })).data).toEqual({ ok: false, reason: "not_oauth" });
    // Not a demo identity either.
    expect((await plain.client.rpc("register_demo_session")).data).toEqual({ ok: false, reason: "not_a_demo_identity" });
    expect((await serviceClient().from("session_logins").select("session_id").eq("user_id", plain.id)).data).toEqual([]);
  });

  it("keeps the record to itself: nobody reads sign-in records or demo identities from the API", async () => {
    expect((await plain.client.from("session_logins" as never).select("*")).error?.code).toBe(DENIED);
    expect((await plain.client.from("demo_identities" as never).select("*")).error?.code).toBe(DENIED);
    expect((await plain.client.rpc("record_idp_check", { session: "00000000-0000-0000-0000-000000000000", outcome: "revoked" })).error?.code).toBe(DENIED);
  });
});

describe("a workspace that requires Google or Microsoft", () => {
  it("lets in only sessions that signed in the required way, from the required domain and tenant", async () => {
    const ws = await createWorkspace(owner, "Uni");
    await addMember(owner, ws, ana, "editor");
    await addMember(owner, ws, ben, "editor");
    await addMember(owner, ws, plain, "reviewer");
    const ownerGoogle = await viaDemo(owner, "google", "uni.example");
    const anaGoogle = await viaDemo(ana, "google", "uni.example");
    const benAzure = await viaDemo(ben, "azure", "uni.example", TENANT);

    // The preview names who would be shut out before anything is saved.
    const preview = (await ownerGoogle.rpc("preview_workspace_security", { ws, sso: true, providers: ["google", "azure"], domains: ["uni.example"], tenants: [TENANT], reauth: null as never })).data;
    // Everyone else has a session that meets the policy; the password-only reviewer would be shut out.
    expect(preview).toEqual([{ email: plain.email, reason: "sso_required" }]);

    expect((await policy(ownerGoogle, ws, { domains: ["uni.example"], tenants: [TENANT] })).data).toEqual({ ok: true });
    expect(await sees(anaGoogle, ws)).toBe(1);
    expect(await sees(benAzure, ws)).toBe(1);
    expect(await sees(ownerGoogle, ws)).toBe(1);

    // A password session is refused, and told why.
    expect(await sees(plain.client, ws)).toBe(0);
    expect(await access(plain.client, ws)).toEqual({ ok: false, reason: "sso_required", providers: ["azure", "google"] });
    // Even the same person, through a password session.
    expect(await access(ana.client, ws)).toMatchObject({ ok: false, reason: "sso_required" });

    // Another domain, another tenant.
    const outsider = await createUser("sso-outsider");
    // The owner acts through their Google session now: their password session is refused here too.
    await addMember({ ...owner, client: ownerGoogle }, ws, outsider, "reviewer");
    const outsiderGoogle = await viaDemo(outsider, "google", null);
    expect(await access(outsiderGoogle, ws)).toMatchObject({ ok: false, reason: "domain_not_allowed" });
    const wrongTenant = await viaDemo(outsider, "azure", "uni.example", "99999999-2222-3333-4444-555555555555");
    expect(await access(wrongTenant, ws)).toMatchObject({ ok: false, reason: "tenant_not_allowed" });

    // Only Microsoft now.
    expect((await policy(ownerGoogle, ws, { providers: ["azure"] })).data).toEqual({ ok: false, locks_you_out: "provider_not_allowed" });
    const ownerAzure = await viaDemo(owner, "azure", "uni.example", TENANT);
    expect((await policy(ownerAzure, ws, { providers: ["azure"] })).data).toEqual({ ok: true });
    expect(await access(anaGoogle, ws)).toMatchObject({ ok: false, reason: "provider_not_allowed" });
    expect(await sees(benAzure, ws)).toBe(1);

    const events = (await db.from("security_events").select("kind, reason").eq("workspace_id", ws)).data ?? [];
    expect(events.map((event) => event.reason).sort()).toEqual(
      expect.arrayContaining(["sso_required", "domain_not_allowed", "tenant_not_allowed", "provider_not_allowed"]),
    );
    expect(events.every((event) => event.kind === "sso_denied")).toBe(true);
  });

  it("is set by owners only, never one that shuts out the owner saving it, and is checked", async () => {
    const ws = await createWorkspace(owner, "Policy");
    await addMember(owner, ws, ana, "editor");
    expect((await policy(ana.client, ws, {})).data).toEqual({ ok: false, denied: "not_owner" });
    // The owner signed in with a password: requiring Google would shut them out.
    expect((await policy(owner.client, ws, {})).data).toEqual({ ok: false, locks_you_out: "sso_required" });
    for (const bad of [{ providers: [] }, { providers: ["github"] }, { domains: ["not a domain"] }, { tenants: ["contoso.example"] }, { reauth: 0 }, { reauth: 10_000 }]) {
      expect((await policy(owner.client, ws, { sso: false, ...bad })).error?.message, JSON.stringify(bad)).toBe("invalid_policy");
    }
    expect((await db.from("workspace_security").select("workspace_id").eq("workspace_id", ws)).data).toEqual([]);
    expect((await ana.client.rpc("preview_workspace_security", { ws, sso: true, providers: ["google"], domains: [], tenants: [], reauth: null as never })).error?.code).toBe(DENIED);
    const { data: audit } = await db.from("security_events").select("actor_id, reason").eq("workspace_id", ws);
    expect(audit).toEqual([{ actor_id: ana.id, reason: "not_owner" }]);
  });
});

describe("signing in again", () => {
  it("is required once a session is older than the workspace allows", async () => {
    const ws = await createWorkspace(owner, "Reauth");
    await addMember(owner, ws, ana, "editor");
    const fresh = await signInAgain(owner);
    expect((await policy(fresh, ws, { sso: false, reauth: 12 })).data).toEqual({ ok: true });
    const anaSession = await signInAgain(ana);
    expect(await sees(anaSession, ws)).toBe(1);
    await sql("update auth.sessions set created_at = now() - interval '13 hours' where id = $1", [await sessionOf(anaSession)]);
    expect(await sees(anaSession, ws)).toBe(0);
    expect(await access(anaSession, ws)).toMatchObject({ ok: false, reason: "reauth_required" });
    expect(await sees(await signInAgain(ana), ws)).toBe(1);
  });
});

describe("the provider check", () => {
  /** Runs the queued check here, marking it done first so no job runner takes it. */
  async function runCheck(session: string) {
    const { data } = await db.from("jobs").update({ status: "done" }).eq("dedupe_key", `check_idp_session:${session}`).select("*").single();
    await handlers.check_idp_session({ db, job: data as Job });
  }

  it("cuts off everywhere, at once, someone turned off at the demo provider, and tells the owners", async () => {
    const ws = await createWorkspace(owner, "Cut off");
    await addMember(owner, ws, ben, "editor");
    const benGoogle = await viaDemo(ben, "google", "uni.example");
    const session = await sessionOf(benGoogle);
    expect(await sees(benGoogle, ws)).toBe(1);

    expect((await ben.client.rpc("request_idp_check", { ws })).data).toEqual({ ok: false, denied: "not_owner" });
    const queued = (await owner.client.rpc("request_idp_check", { ws })).data as { ok: boolean; queued: number };
    expect(queued.ok).toBe(true);
    await runCheck(session);
    expect((await db.from("session_logins").select("idp_checked_at, idp_revoked_at").eq("session_id", session).single()).data).toMatchObject({ idp_revoked_at: null });
    expect(await sees(benGoogle, ws)).toBe(1);

    // The university's IT turns the account off.
    expect((await plain.client.rpc("set_demo_identity_disabled", { identity_email: ben.email, off: true })).data).toBe(true);
    await owner.client.rpc("request_idp_check", { ws });
    await runCheck(session);
    expect(await sees(benGoogle, ws)).toBe(0);
    expect(await access(benGoogle, ws)).toMatchObject({ ok: false, reason: "idp_revoked" });
    const alerts = (await owner.client.from("notifications").select("kind").eq("workspace_id", ws).eq("kind", "security_alert")).data ?? [];
    expect(alerts.length).toBeGreaterThan(0);
    const events = (await db.from("security_events").select("kind, severity, actor_id").eq("workspace_id", ws).eq("kind", "idp_revoked")).data ?? [];
    expect(events).toContainEqual({ kind: "idp_revoked", severity: "high", actor_id: ben.id });
    // And they cannot sign in through the demo provider again while it is off.
    expect((await (await signInAgain(ben)).rpc("register_demo_session")).data).toEqual({ ok: false, reason: "not_a_demo_identity" });
    await plain.client.rpc("set_demo_identity_disabled", { identity_email: ben.email, off: false });
  });

  it("asks Google with the stored refresh token, and only a refused grant cuts the person off", async () => {
    const ws = await createWorkspace(owner, "Real provider");
    await addMember(owner, ws, ana, "editor");
    const session = await signInAgain(ana);
    const id = await sessionOf(session);
    // What the OAuth callback records (the real flow needs Google itself).
    await sql("insert into public.session_logins (session_id, user_id, provider, email, hosted_domain, refresh_enc) values ($1, $2, 'google', $3, 'uni.example', $4)", [
      id,
      ana.id,
      ana.email,
      encrypt("1//refresh-token"),
    ]);
    const sent: string[] = [];
    setIdpFetchForTests(async (_url, init) => {
      sent.push(String(init.body));
      return { status: 503, json: async () => ({}) };
    });
    await owner.client.rpc("request_idp_check", { ws });
    await runCheck(id);
    expect(new URLSearchParams(sent[0]).get("refresh_token")).toBe("1//refresh-token");
    expect((await db.from("session_logins").select("idp_revoked_at, idp_error").eq("session_id", id).single()).data).toEqual({ idp_revoked_at: null, idp_error: "503" });
    expect(await sees(session, ws)).toBe(1);

    setIdpFetchForTests(async () => ({ status: 400, json: async () => ({ error: "invalid_grant" }) }));
    await sql("update public.session_logins set idp_checked_at = null where session_id = $1", [id]);
    await owner.client.rpc("request_idp_check", { ws });
    await runCheck(id);
    expect(await sees(session, ws)).toBe(0);
    expect(await access(session, ws)).toMatchObject({ ok: false, reason: "idp_revoked" });
  });

  it("fails closed: no token is not a Google sign-in, and a token nobody can read cuts the session off", async () => {
    const ws = await createWorkspace(owner, "Fail closed");
    await addMember(owner, ws, ben, "editor");
    const ownerGoogle = await viaDemo(owner, "google", "uni.example");
    expect((await policy(ownerGoogle, ws, { domains: ["uni.example"] })).data).toEqual({ ok: true });

    // Recorded as Google but with nothing to check it by: it does not count.
    const tokenless = await signInAgain(ben);
    await sql("insert into public.session_logins (session_id, user_id, provider, email, hosted_domain) values ($1, $2, 'google', $3, 'uni.example')", [
      await sessionOf(tokenless),
      ben.id,
      ben.email,
    ]);
    expect(await access(tokenless, ws)).toMatchObject({ ok: false, reason: "sso_required" });

    // A token the app cannot decrypt (made up, say) is cut off at its first check.
    const forged = await signInAgain(ben);
    const id = await sessionOf(forged);
    await sql("insert into public.session_logins (session_id, user_id, provider, email, hosted_domain, refresh_enc) values ($1, $2, 'google', $3, 'uni.example', 'not-a-real-ciphertext')", [
      id,
      ben.id,
      ben.email,
    ]);
    expect(await sees(forged, ws)).toBe(1);
    setIdpFetchForTests(async () => {
      throw new Error("the provider must not be asked about a token nobody can read");
    });
    await ownerGoogle.rpc("request_idp_check", { ws });
    await runCheck(id);
    expect(await access(forged, ws)).toMatchObject({ ok: false, reason: "idp_revoked" });
  });
});
