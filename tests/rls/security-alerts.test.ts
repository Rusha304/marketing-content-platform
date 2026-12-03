import { afterAll, afterEach, describe, expect, it } from "vitest";
import { handlers } from "@/lib/jobs/handlers";
import { setAlertFetchForTests } from "@/lib/jobs/handlers/alerts";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { Job } from "@/lib/jobs/runner";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient } from "./clients";

// High-severity security events reach the owners by email, as a digest, at
// most every ten minutes per workspace.

process.env.RESEND_API_KEY ||= "re_test_key";
const db = serviceClient();

afterEach(() => setAlertFetchForTests(undefined));
afterAll(deleteCreatedUsers);

/** Takes the workspace's alert job before any job runner does, and runs it here. */
async function runAlerts(ws: string) {
  const { data } = await db.from("jobs").update({ status: "done" }).eq("dedupe_key", `email_security_alerts:${ws}`).select("*").single();
  return handlers.email_security_alerts({ db, job: data as Job });
}

describe("security alert emails", () => {
  it("go to every active owner as one digest, and the next waits ten minutes", async () => {
    const owner = await createUser("alerts-owner");
    const second = await createUser("alerts-second");
    const editor = await createUser("alerts-editor");
    const ws = await createWorkspace(owner, "Alerts");
    await addMember(owner, ws, second, "owner");
    await addMember(owner, ws, editor, "editor");

    const sent: { to: string; subject: string; text: string }[] = [];
    setAlertFetchForTests(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string };
      sent.push({ to: body.to[0]!, subject: body.subject, text: body.text });
      return new Response("{}", { status: 200 });
    });

    // A medium event is not emailed; a high one is.
    await db.rpc("record_security_event", { ws, what: "file_blocked", level: "medium", action_name: "upload", why: "macros" });
    expect((await db.from("jobs").select("id").eq("dedupe_key", `email_security_alerts:${ws}`)).data).toEqual([]);
    await db.rpc("record_security_event", { ws, what: "idp_revoked", level: "high", action_name: "sign_in_check", why: "idp_revoked" });
    await runAlerts(ws);
    expect(sent.map((email) => email.to).sort()).toEqual([owner.email, second.email].sort());
    expect(sent[0]!.subject).toBe("A security alert in Alerts");
    expect(sent[0]!.text).toContain("Turned off at the identity provider: turned off at Google or Microsoft");
    expect(sent[0]!.text).toContain(`/${ws}/security?open=1`);
    expect((await db.from("security_events").select("alerted_at").eq("workspace_id", ws).eq("severity", "high").single()).data?.alerted_at).not.toBeNull();

    // Another alert soon after waits for the digest.
    await db.rpc("record_security_event", { ws, what: "approval_rule_denied", level: "high", action_name: "approve", why: "rule_requires_owner" });
    await expect(runAlerts(ws)).rejects.toBeInstanceOf(RetryLaterError);
    expect(sent).toHaveLength(2);
  });
});
