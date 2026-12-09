/**
 * The stages a campaign's posts go through in the AI pipeline, shared by the
 * server page and the client progress panel (a list exported from a client
 * module is only a reference on the server, never the list itself).
 */
export const STAGES = ["writing", "written", "designing", "reviewing", "polishing", "ready"] as const;
export type Stage = (typeof STAGES)[number];

/** The steps a campaign shows: "written" (a person reads the posts) only where its posts wait for one. */
export function stepsFor(pausesAfterWriting: boolean): Stage[] {
  return STAGES.filter((stage) => pausesAfterWriting || stage !== "written");
}

export function isStage(value: string | null | undefined): value is Stage {
  return (STAGES as readonly string[]).includes(value ?? "");
}

export interface PendingPost {
  id: string;
  /** "Instagram · English", worded on the server. */
  label: string;
  /** "written": written, and checked or being checked, before it is designed. */
  state: "writing" | "written" | "designing" | "awaiting_preview" | "reviewing" | "fixing";
  /** A written post's own first words, shown in its place instead of a placeholder. */
  preview?: { headline: string; line: string };
}
