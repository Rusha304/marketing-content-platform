import "server-only";
import type { Database } from "@/lib/db/types";
import { createClient } from "@/lib/db/server";

export type SecurityEventKind = Database["public"]["Enums"]["security_event_kind"];
export type SecuritySeverity = Database["public"]["Enums"]["security_severity"];

export const SECURITY_PAGE_SIZE = 50;

export interface SecurityEventRow {
  id: string;
  kind: SecurityEventKind;
  severity: SecuritySeverity;
  action: string;
  reason: string;
  entityType: string | null;
  entityId: string | null;
  data: Record<string, unknown>;
  count: number;
  firstSeen: string;
  lastSeen: string;
  acknowledged: boolean;
  actorEmail: string | null;
  actorKnown: boolean;
  sourceTitle: string | null;
}

export interface QuarantinedSource {
  id: string;
  title: string;
  chunks: number;
  signals: string[];
}

/** One page of the workspace's security log (owners only; others get nothing through RLS). */
export async function listSecurityEvents(
  workspace: string,
  { kind, open, page }: { kind?: SecurityEventKind; open?: boolean; page: number },
) {
  const supabase = await createClient();
  const filtered = <Q extends { eq: (column: "kind", value: SecurityEventKind) => Q; is: (column: "acknowledged_at", value: null) => Q }>(query: Q) => {
    let next = query;
    if (kind) next = next.eq("kind", kind);
    if (open) next = next.is("acknowledged_at", null);
    return next;
  };
  // Counted first, so a page that emptied (its events marked reviewed, say) shows the last real page instead of failing.
  const counted = await filtered(supabase.from("security_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspace));
  if (counted.error) throw new Error(`Could not count the security log: ${counted.error.message}`);
  const size = SECURITY_PAGE_SIZE;
  const lastPage = Math.max(1, Math.ceil((counted.count ?? 0) / size));
  const from = (Math.min(Math.max(1, page), lastPage) - 1) * size;
  const { data, error } = await filtered(
    supabase
      .from("security_events")
      .select("id, kind, severity, action, reason, entity_type, entity_id, data, count, first_seen, last_seen, acknowledged_at, actor_id")
      .eq("workspace_id", workspace),
  )
    .order("last_seen", { ascending: false })
    .order("id")
    .range(from, from + size - 1);
  if (error) throw new Error(`Could not load the security log: ${error.message}`);
  const count = counted.count;

  const actorIds = [...new Set(data.flatMap((row) => (row.actor_id ? [row.actor_id] : [])))];
  const sourceIds = [...new Set(data.flatMap((row) => (row.entity_type === "source" && row.entity_id ? [row.entity_id] : [])))];
  const [emails, sources] = await Promise.all([
    actorIds.length ? supabase.rpc("member_emails", { ws: workspace, users: actorIds }) : null,
    sourceIds.length ? supabase.from("sources").select("id, title, url, storage_path").eq("workspace_id", workspace).in("id", sourceIds) : null,
  ]);
  const emailById = new Map((emails?.data ?? []).map((row) => [row.user_id, row.email]));
  const titleById = new Map(
    (sources?.data ?? []).map((row) => [row.id, row.title || row.url || row.storage_path?.split("/").at(-1) || ""]),
  );

  const total = count ?? 0;
  return {
    total,
    pageCount: Math.max(1, Math.ceil(total / size)),
    items: data.map<SecurityEventRow>((row) => ({
      id: row.id,
      kind: row.kind,
      severity: row.severity,
      action: row.action,
      reason: row.reason,
      entityType: row.entity_type,
      entityId: row.entity_id,
      data: (row.data ?? {}) as Record<string, unknown>,
      count: row.count,
      firstSeen: row.first_seen,
      lastSeen: row.last_seen,
      acknowledged: row.acknowledged_at !== null,
      actorEmail: (row.actor_id && emailById.get(row.actor_id)) || null,
      actorKnown: row.actor_id !== null,
      sourceTitle: row.entity_id ? (titleById.get(row.entity_id) ?? null) : null,
    })),
  };
}

/** Sources with text held back from the AI. */
export async function listQuarantined(workspace: string): Promise<QuarantinedSource[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("source_chunks")
    .select("source_id, sources(title, url, storage_path, security)")
    .eq("workspace_id", workspace)
    .eq("quarantined", true)
    .limit(500);
  if (error) throw new Error(`Could not load the quarantine: ${error.message}`);
  const bySource = new Map<string, QuarantinedSource>();
  for (const row of data) {
    const source = row.sources;
    const entry = bySource.get(row.source_id) ?? {
      id: row.source_id,
      title: source?.title || source?.url || source?.storage_path?.split("/").at(-1) || "",
      chunks: 0,
      signals: Array.isArray((source?.security as { signals?: unknown })?.signals)
        ? ((source?.security as { signals: string[] }).signals)
        : [],
    };
    entry.chunks += 1;
    bySource.set(row.source_id, entry);
  }
  return [...bySource.values()];
}

/** How many unreviewed events there are, for the sidebar and dashboard. */
export async function openSecurityEvents(workspace: string): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase
    .from("security_events")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .is("acknowledged_at", null);
  return count ?? 0;
}

/** The workspace's sign-in policy, or the defaults when none was saved. */
export async function signInPolicy(workspace: string): Promise<{
  ssoRequired: boolean;
  providers: ("google" | "azure")[];
  domains: string[];
  tenants: string[];
  reauthHours: number | null;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("workspace_security").select("*").eq("workspace_id", workspace).maybeSingle();
  if (error) throw new Error(`Could not read the sign-in policy: ${error.message}`);
  return {
    ssoRequired: data?.sso_required ?? false,
    providers: (data?.allowed_providers ?? ["google", "azure"]).filter((provider): provider is "google" | "azure" => provider === "google" || provider === "azure"),
    domains: data?.allowed_domains ?? [],
    tenants: data?.azure_tenants ?? [],
    reauthHours: data?.reauth_hours ?? null,
  };
}

export type PostureItem = "ssoRequired" | "reauth" | "secondOwner" | "approvalRules" | "quarantine" | "highAlerts";

export interface Posture {
  items: { key: PostureItem; ok: boolean; count?: number }[];
  /** How many of the checks pass. */
  passing: number;
}

/**
 * A short checklist of how well a workspace is protected, from what is
 * already stored: the sign-in policy, a second owner to fall back on,
 * approval rules, anything held back from the AI, and high-severity alerts
 * nobody has looked at. Owners only, through RLS.
 */
export async function securityPosture(workspace: string, quarantined: number): Promise<Posture> {
  const supabase = await createClient();
  const [policy, owners, rules, alerts] = await Promise.all([
    supabase.from("workspace_security").select("sso_required, reauth_hours").eq("workspace_id", workspace).maybeSingle(),
    supabase.from("workspace_members").select("user_id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("role", "owner").eq("status", "active"),
    supabase.from("approval_rules").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("enabled", true),
    supabase.from("security_events").select("id", { count: "exact", head: true }).eq("workspace_id", workspace).eq("severity", "high").is("acknowledged_at", null),
  ]);
  for (const result of [policy, owners, rules, alerts]) {
    if (result.error) throw new Error(`Could not read the security posture: ${result.error.message}`);
  }
  const items: Posture["items"] = [
    { key: "ssoRequired", ok: policy.data?.sso_required === true },
    { key: "reauth", ok: policy.data?.reauth_hours != null },
    { key: "secondOwner", ok: (owners.count ?? 0) >= 2, count: owners.count ?? 0 },
    { key: "approvalRules", ok: (rules.count ?? 0) > 0, count: rules.count ?? 0 },
    { key: "quarantine", ok: quarantined === 0, count: quarantined },
    { key: "highAlerts", ok: (alerts.count ?? 0) === 0, count: alerts.count ?? 0 },
  ];
  return { items, passing: items.filter((item) => item.ok).length };
}
