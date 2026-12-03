import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/lib/auth/session";
import { csvRow } from "@/lib/csv/write";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import { workspaceIdSchema } from "@/lib/validation";

/** The workspace's security log as CSV, newest first, for owners (row-level security returns nothing to anyone else). */
export async function GET(_request: NextRequest, { params }: RouteContext<"/[workspace]/security/export">) {
  const { workspace } = await params;
  if (!workspaceIdSchema.safeParse(workspace).success) return new NextResponse("Not found", { status: 404 });
  await requireUser(`/${workspace}/security`);
  const supabase = await createClient();
  const owner = await supabase.rpc("my_access", { ws: workspace, quiet: true });
  if ((owner.data as { role?: string } | null)?.role !== "owner") return new NextResponse("Not found", { status: 404 });

  // Page by page: the Data API returns at most 1,000 rows a request, whatever the limit asks.
  const PAGE = 1000;
  const data: Database["public"]["Tables"]["security_events"]["Row"][] = [];
  for (let from = 0; from < 50_000; from += PAGE) {
    const page = await supabase
      .from("security_events")
      .select("*")
      .eq("workspace_id", workspace)
      .order("last_seen", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (page.error) return new NextResponse("Could not read the security log", { status: 500 });
    data.push(...page.data);
    if (page.data.length < PAGE) break;
  }
  const actors = [...new Set(data.flatMap((row) => (row.actor_id ? [row.actor_id] : [])))];
  const emails = actors.length ? ((await supabase.rpc("member_emails", { ws: workspace, users: actors })).data ?? []) : [];
  const emailOf = new Map(emails.map((row) => [row.user_id, row.email]));

  const lines = [
    csvRow(["last_seen", "first_seen", "kind", "severity", "action", "reason", "actor", "entity_type", "entity_id", "count", "acknowledged_at"]),
    ...data.map((row) =>
      csvRow([
        row.last_seen,
        row.first_seen,
        row.kind,
        row.severity,
        row.action,
        row.reason,
        row.actor_id ? (emailOf.get(row.actor_id) ?? row.actor_id) : "system",
        row.entity_type,
        row.entity_id,
        row.count,
        row.acknowledged_at,
      ]),
    ),
  ];
  return new NextResponse(`${lines.join("\r\n")}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="security-log-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
