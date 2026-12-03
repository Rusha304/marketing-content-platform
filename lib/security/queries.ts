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
  let query = supabase
    .from("security_events")
    .select("id, kind, severity, action, reason, entity_type, entity_id, data, count, first_seen, last_seen, acknowledged_at, actor_id", { count: "exact" })
    .eq("workspace_id", workspace);
  if (kind) query = query.eq("kind", kind);
  if (open) query = query.is("acknowledged_at", null);
  const size = SECURITY_PAGE_SIZE;
  const from = (Math.max(1, page) - 1) * size;
  const { data, count, error } = await query.order("last_seen", { ascending: false }).order("id").range(from, from + size - 1);
  if (error) throw new Error(`Could not load the security log: ${error.message}`);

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
