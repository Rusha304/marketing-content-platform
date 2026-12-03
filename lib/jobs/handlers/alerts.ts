import { createTranslator } from "next-intl";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

/**
 * Emails a workspace's active owners the high-severity security events
 * nobody has been emailed about yet, as one digest. At most one digest every
 * ten minutes per workspace: alerts arriving sooner wait and go together. The
 * in-app notification has already been made either way, so a failure here
 * loses nothing.
 */

const SPACING_MS = 10 * 60_000;
const DIGEST_SIZE = 50;

type Fetch = Parameters<typeof sendEmail>[1];
let testFetch: Fetch | undefined;

/** Tests swap Resend for a fake. */
export function setAlertFetchForTests(fetchImpl: Fetch | undefined) {
  testFetch = fetchImpl;
}

export async function emailSecurityAlerts({ db, job }: JobContext) {
  const ws = job.workspace_id;
  const pending = await db
    .from("security_events")
    .select("id, kind, reason, action, count, last_seen")
    .eq("workspace_id", ws)
    .eq("severity", "high")
    .is("alerted_at", null)
    .order("first_seen")
    .limit(DIGEST_SIZE);
  if (pending.error) throw new Error(`Could not read alerts: ${pending.error.message}`);
  const events = pending.data;
  if (events.length === 0) return;
  const done = async () => {
    const marked = await db.from("security_events").update({ alerted_at: new Date().toISOString() }).in("id", events.map((event) => event.id));
    if (marked.error) throw new Error(`Could not mark alerts: ${marked.error.message}`);
  };
  // Without email there is nothing to send; the alerts are in the app.
  if (!env().RESEND_API_KEY && !testFetch) return done();

  const last = await db
    .from("security_events")
    .select("alerted_at")
    .eq("workspace_id", ws)
    .not("alerted_at", "is", null)
    .order("alerted_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) throw new Error(`Could not read the last alert: ${last.error.message}`);
  const since = last.data?.alerted_at ? Date.now() - new Date(last.data.alerted_at).getTime() : Infinity;
  if (since < SPACING_MS) throw new RetryLaterError("An alert went out recently", Math.ceil((SPACING_MS - since) / 1000));

  const [owners, workspace] = await Promise.all([
    db.rpc("workspace_owner_emails", { ws }),
    db.from("workspaces").select("name, default_language").eq("id", ws).single(),
  ]);
  if (owners.error || workspace.error) throw new Error("Could not read who to alert");
  const locale = workspace.data.default_language.startsWith("ko") ? "ko" : "en";
  const t = createTranslator({ locale, messages: locale === "ko" ? ko : en });
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso));
  const lines = events.map((event) =>
    t("securityEmail.line", {
      kind: t(`security.kinds.${event.kind}` as "security.kinds.permission_denied"),
      reason: t.has(`security.reasons.${event.reason}` as "security.reasons.macros") ? t(`security.reasons.${event.reason}` as "security.reasons.macros") : event.reason,
      count: event.count,
      when: when(event.last_seen),
    }),
  );
  const values = { workspace: workspace.data.name, count: events.length, link: `${env().APP_URL}/${ws}/security?open=1` };
  const subject = t("securityEmail.subject", values);
  const text = [t("securityEmail.intro", values), "", ...lines, "", t("securityEmail.outro", values)].join("\n");
  const batch = events.map((event) => event.id).sort()[0];
  await Promise.all(
    (owners.data ?? []).map((owner) =>
      sendEmail({ to: owner.email, subject, text, idempotencyKey: `security-alert-${ws}-${batch}-${owner.email}` }, testFetch ?? fetch),
    ),
  );
  await done();
  // More than one digest's worth waiting: come back for the rest after the usual spacing.
  if (events.length === DIGEST_SIZE) throw new RetryLaterError("More alerts wait for the next digest", SPACING_MS / 1000);
}
