/**
 * The stages a campaign's posts go through in the AI pipeline, shared by the
 * server page and the client progress panel (a list exported from a client
 * module is only a reference on the server, never the list itself).
 */
export const STAGES = ["writing", "designing", "reviewing", "polishing", "ready"] as const;
export type Stage = (typeof STAGES)[number];

export function isStage(value: string | null | undefined): value is Stage {
  return (STAGES as readonly string[]).includes(value ?? "");
}

export interface PendingPost {
  id: string;
  /** "Instagram · English", worded on the server. */
  label: string;
  state: "writing" | "designing" | "awaiting_preview" | "reviewing" | "fixing";
}
