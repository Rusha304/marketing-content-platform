import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";

/** A workspace's items for the board, the strategy pages and the recommendation job: at most this many, newest first. */
export const MAX_ITEMS = 5000;
/** The Data API returns at most this many rows a request (supabase/config.jsonc api.max_rows). */
const PAGE = 1000;

/**
 * The workspace's items, newest first, read a page at a time so the Data
 * API's row cap never cuts the list short; `truncated` says when there were
 * more than MAX_ITEMS.
 */
export async function allItems<T>(client: SupabaseClient<Database>, workspace: string, columns: string): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from <= MAX_ITEMS; from += PAGE) {
    const { data, error } = await client
      .from("content_items")
      .select(columns)
      .eq("workspace_id", workspace)
      .order("published_at", { ascending: false })
      .order("id")
      .range(from, Math.min(from + PAGE, MAX_ITEMS + 1) - 1);
    if (error) throw new Error(`Could not load items: ${error.message}`);
    rows.push(...(data as unknown as T[]));
    if (data.length < PAGE) break;
  }
  return { rows: rows.slice(0, MAX_ITEMS), truncated: rows.length > MAX_ITEMS };
}
