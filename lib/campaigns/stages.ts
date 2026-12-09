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

/**
 * The stage a campaign's progress shows. A campaign written again starts from
 * its last run's "ready" for a moment, which would tick every step: while it
 * is generating, that "ready" reads as writing.
 */
export function shownStage(status: string, stage: string | null | undefined): Stage {
  if (isStage(stage) && !(status === "generating" && stage === "ready")) return stage;
  return status === "generating" ? "writing" : "ready";
}

/**
 * How many posts count as done in the progress bar. While a run writes, or
 * waits for its post to be picked, the posts on the page are the last run's,
 * about to be replaced: none of them is progress.
 */
export function postsDone(status: string, stage: Stage, shown: number): number {
  return status === "generating" && (stage === "writing" || stage === "written") ? 0 : shown;
}
