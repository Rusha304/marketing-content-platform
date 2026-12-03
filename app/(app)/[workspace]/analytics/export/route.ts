import { NextResponse, type NextRequest } from "next/server";
import { csvCell, inPeriod, matchesFilters, ranked, readFilters } from "@/lib/analytics/board";
import { measurements } from "@/lib/analytics/queries";
import { getUser } from "@/lib/auth/session";
import { workspaceIdSchema } from "@/lib/validation";
import { getWorkspace } from "@/lib/workspaces/queries";

const COLUMNS = [
  "posted",
  "provider",
  "account",
  "origin",
  "media",
  "content_type",
  "content_type_source",
  "language",
  "campaign",
  "views",
  "reach",
  "likes",
  "comments",
  "shares",
  "saves",
  "engagement_rate",
  "lift",
  "mature",
  "permalink",
  "caption",
] as const;

/**
 * The board's items, with the same filters, as CSV. Every cell is neutralised
 * so a caption that starts with "=" cannot run as a spreadsheet formula.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: id } = await params;
  if (!workspaceIdSchema.safeParse(id).success) return new NextResponse(null, { status: 404 });
  if (!(await getUser())) return new NextResponse(null, { status: 401 });
  const workspace = await getWorkspace(id);
  const filters = readFilters(Object.fromEntries(request.nextUrl.searchParams));
  const now = new Date();
  const data = await measurements(workspace, now);
  const accounts = new Map(data.accounts.map((account) => [account.id, account.name]));
  const items = ranked(data.measured.filter((item) => matchesFilters(item, filters) && inPeriod(item, now, filters.days)));
  const lines = [COLUMNS.join(",")];
  for (const item of items) {
    const row = data.rows.get(item.id)!;
    const values: Record<(typeof COLUMNS)[number], unknown> = {
      posted: item.publishedAt.toISOString(),
      provider: item.provider,
      account: accounts.get(item.accountId) ?? "",
      origin: row.origin,
      media: item.mediaKind,
      content_type: item.contentType ?? "",
      content_type_source: row.content_type_source ?? "",
      language: item.language ?? "",
      campaign: item.campaignId ? (data.campaigns.get(item.campaignId) ?? "") : "",
      views: item.views,
      reach: row.latest_reach,
      likes: row.latest_likes,
      comments: row.latest_comments,
      shares: row.latest_shares,
      saves: row.latest_saves,
      engagement_rate: item.engagementRate === null ? "" : item.engagementRate.toFixed(4),
      lift: item.lift === null ? "" : item.lift.toFixed(3),
      mature: item.mature ? "yes" : "no",
      permalink: row.permalink ?? "",
      caption: row.caption,
    };
    lines.push(COLUMNS.map((column) => csvCell(values[column])).join(","));
  }
  const day = now.toISOString().slice(0, 10);
  return new NextResponse(`﻿${lines.join("\r\n")}\r\n`, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="analytics-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
}
