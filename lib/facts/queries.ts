import "server-only";
import { limits } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import type { FactCheckStatus, FactChecks } from "@/lib/facts/crosscheck";

/**
 * The workspace's Facts page: every fact read from its sources, by what a
 * person still has to do with it. Details people supplied to one campaign are
 * listed on that campaign instead.
 */
export const FACT_TABS = ["needs-person", "in-use", "confirmed", "rejected"] as const;
export type FactTab = (typeof FACT_TABS)[number];

export function isFactTab(value: unknown): value is FactTab {
  return (FACT_TABS as readonly unknown[]).includes(value);
}

type Attribute = Database["public"]["Enums"]["fact_attribute"];
type Status = Database["public"]["Enums"]["fact_status"];

/** The words around where a value was found, with the value marked. */
export interface Evidence {
  before: string;
  match: string;
  after: string;
}

export interface ReviewFact {
  id: string;
  subject: string;
  attribute: Attribute;
  valueText: string;
  page: number | null;
  status: Status;
  edited: boolean;
  checkStatus: FactCheckStatus;
  needsPerson: boolean;
  conflictId: string | null;
  source: { id: string; title: string };
  /** Where the value is written in its source, when the check found it. */
  evidence: Evidence | null;
  /** What the second reading found instead, as written. */
  secondValue: string | null;
  secondBy: "model" | "rules" | null;
  secondVerdict: "agreed" | "disagreed" | "missing" | "skipped" | null;
  /** Whether the checks have run on it yet. */
  checked: boolean;
  createdAt: string;
}

export interface ConflictView {
  id: string;
  attribute: Attribute;
  subject: string;
  facts: ReviewFact[];
  /** The campaign whose own files disagree; null for business files. */
  campaign: string | null;
}

const COLUMNS =
  "id, subject, attribute, value_text, page, status, edited, check_status, checks, needs_person, conflict_id, source_id, created_at, sources!facts_source_id_fkey!inner(id, title, url, business), source_chunks(content)";

const AROUND = 60;

type Row = {
  id: string;
  subject: string;
  attribute: Attribute;
  value_text: string;
  page: number | null;
  status: Status;
  edited: boolean;
  check_status: FactCheckStatus;
  checks: unknown;
  needs_person: boolean | null;
  conflict_id: string | null;
  source_id: string | null;
  created_at: string;
  sources: { id: string; title: string; url: string | null } | null;
  source_chunks: { content: string } | null;
};

function evidenceOf(content: string | undefined, checks: FactChecks): Evidence | null {
  const { start, end, ok } = checks.grounding ?? {};
  if (!content || !ok || start === undefined || end === undefined || end <= start || end > content.length) return null;
  const from = Math.max(0, start - AROUND);
  const to = Math.min(content.length, end + AROUND);
  const tidy = (text: string) => text.replace(/\s+/g, " ");
  return {
    before: (from > 0 ? "…" : "") + tidy(content.slice(from, start)).trimStart(),
    match: content.slice(start, end),
    after: tidy(content.slice(end, to)).trimEnd() + (to < content.length ? "…" : ""),
  };
}

function toFact(row: Row): ReviewFact {
  const checks = (row.checks ?? {}) as FactChecks;
  return {
    id: row.id,
    subject: row.subject,
    attribute: row.attribute,
    valueText: row.value_text,
    page: row.page,
    status: row.status,
    edited: row.edited,
    checkStatus: row.check_status,
    needsPerson: row.needs_person ?? true,
    conflictId: row.conflict_id,
    source: { id: row.sources?.id ?? row.source_id ?? "", title: row.sources?.title || row.sources?.url || "" },
    evidence: evidenceOf(row.source_chunks?.content, checks),
    secondValue: checks.second?.value ?? null,
    secondBy: checks.second?.by ?? null,
    secondVerdict: checks.second?.verdict ?? null,
    checked: Boolean(checks.checkedAt),
    createdAt: row.created_at,
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the query builder's own type, narrowed per tab
function filter<Q extends { eq: (...args: any[]) => Q }>(query: Q, tab: FactTab): Q {
  switch (tab) {
    case "needs-person":
      return query.eq("status", "extracted").eq("needs_person", true);
    case "in-use":
      return query.eq("status", "extracted").eq("needs_person", false);
    case "confirmed":
      return query.eq("status", "confirmed");
    case "rejected":
      return query.eq("status", "rejected");
  }
}

export interface FactsPage {
  tab: FactTab;
  facts: ReviewFact[];
  counts: Record<FactTab, number>;
  /** Of the facts waiting for a person, those both checks agreed on: what "Confirm all agreed" confirms. */
  agreed: number;
  total: number;
  page: number;
  pageCount: number;
  /** Facts on this page read in the last few minutes and not checked yet: the page refreshes until they are. */
  checking: boolean;
}

/** A check that has not run this long after its fact was read is not waited for. */
const CHECKING_WINDOW_MS = 10 * 60 * 1000;

/** Only facts of business files: a campaign's own files' facts show in that campaign alone. */
const BUSINESS = "sources!facts_source_id_fkey!inner(business)";

/** One tab of the Facts page (the business details), 50 a page, newest first, with every tab's count. */
export async function listFacts(workspace: string, tab: FactTab, requestedPage = 1): Promise<FactsPage> {
  const supabase = await createClient();
  const count = (which: FactTab) =>
    filter(
      supabase
        .from("facts")
        .select(`id, ${BUSINESS}`, { count: "exact", head: true })
        .eq("workspace_id", workspace)
        .not("source_id", "is", null)
        .eq("sources.business", true),
      which,
    );
  const [needs, inUse, confirmed, rejected, agreed] = await Promise.all([
    count("needs-person"),
    count("in-use"),
    count("confirmed"),
    count("rejected"),
    count("needs-person").eq("check_status", "agreed"),
  ]);
  for (const result of [needs, inUse, confirmed, rejected, agreed]) {
    if (result.error) throw new Error(`Could not count facts: ${result.error.message}`);
  }
  const counts: Record<FactTab, number> = {
    "needs-person": needs.count ?? 0,
    "in-use": inUse.count ?? 0,
    confirmed: confirmed.count ?? 0,
    rejected: rejected.count ?? 0,
  };
  const total = counts[tab];
  const size = limits.library.pageSize;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);

  const { data, error } = await filter(
    supabase.from("facts").select(COLUMNS).eq("workspace_id", workspace).not("source_id", "is", null).eq("sources.business", true),
    tab,
  )
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * size, page * size - 1);
  if (error) throw new Error(`Could not load facts: ${error.message}`);
  const facts = (data as unknown as Row[]).map(toFact);
  const now = Date.now();
  return {
    tab,
    facts,
    checking: facts.some((fact) => !fact.checked && fact.status === "extracted" && now - Date.parse(fact.createdAt) < CHECKING_WINDOW_MS),
    counts,
    agreed: agreed.count ?? 0,
    total,
    page,
    pageCount,
  };
}

/**
 * Open conflicts between sources, oldest first, each with its facts side by
 * side: the business files', and those inside one campaign's own files
 * (named, as nowhere else shows them). Two campaigns never conflict.
 */
export async function openConflicts(workspace: string): Promise<ConflictView[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("fact_conflicts")
    .select("id, attribute, subject")
    .eq("workspace_id", workspace)
    .eq("status", "open")
    .order("created_at")
    .limit(50);
  if (error) throw new Error(`Could not load conflicts: ${error.message}`);
  if (data.length === 0) return [];
  const facts = await supabase
    .from("facts")
    .select(COLUMNS)
    .in("conflict_id", data.map((conflict) => conflict.id))
    .neq("status", "rejected")
    .order("created_at");
  if (facts.error) throw new Error(`Could not load the conflicting facts: ${facts.error.message}`);
  const rows = (facts.data as unknown as Row[]).map(toFact);
  const owners = await supabase
    .from("sources")
    .select("id, campaign_id, campaigns!sources_campaign_fkey(name)")
    .eq("workspace_id", workspace)
    .in("id", [...new Set(rows.map((fact) => fact.source.id).filter(Boolean))])
    .not("campaign_id", "is", null);
  if (owners.error) throw new Error(`Could not load the conflicting files: ${owners.error.message}`);
  const campaignOf = new Map(
    owners.data.map((row) => [row.id, (row.campaigns as unknown as { name: string } | null)?.name ?? null]),
  );
  return data
    .map((conflict) => {
      const list = rows.filter((fact) => fact.conflictId === conflict.id);
      return { ...conflict, facts: list, campaign: list.map((fact) => campaignOf.get(fact.source.id) ?? null).find(Boolean) ?? null };
    })
    .filter((conflict) => conflict.facts.length > 1);
}

/** How many facts wait for a person, for the navigation badge and the dashboard. */
export async function factsNeedingPerson(workspace: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("facts")
    .select(`id, ${BUSINESS}`, { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .not("source_id", "is", null)
    .eq("sources.business", true)
    .eq("status", "extracted")
    .eq("needs_person", true);
  if (error) throw new Error(`Could not count facts: ${error.message}`);
  return count ?? 0;
}
