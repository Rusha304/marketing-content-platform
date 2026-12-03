import { afterEach, describe, expect, it, vi } from "vitest";
import type { Adaptation } from "@/lib/ai/schemas";
import type { CampaignRow } from "@/lib/campaigns/context";
import type { ServiceClient } from "@/lib/db/service";
import { saveNotes } from "@/lib/jobs/handlers/campaign";

// The language notes only explain posts that are already saved, so a set the
// table refuses must not fail the job that wrote the posts.

const campaign = { id: "c1", workspace_id: "w1" } as CampaignRow;
const adaptation: Adaptation = { formality: "polite", notes: [{ aspect: "tone", note: "Warmer greeting." }] };

/** A stand-in for the service client that answers each upsert in turn and records what was sent. */
function fakeDb(answers: { error: { code: string; message: string } | null }[]) {
  const sent: { notes: unknown }[] = [];
  const db = {
    from: () => ({
      upsert: async (row: { notes: unknown }) => {
        sent.push(row);
        return answers.shift() ?? { error: null };
      },
    }),
  } as unknown as ServiceClient;
  return { db, sent };
}

describe("saveNotes", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the register without notes when the table's check refuses them", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db, sent } = fakeDb([{ error: { code: "23514", message: "violates check constraint" } }, { error: null }]);
    await expect(saveNotes(db, campaign, "ja", adaptation)).resolves.toBeUndefined();
    expect(sent.map((row) => row.notes)).toEqual([adaptation.notes, []]);
  });

  it("still fails on any other error", async () => {
    const { db, sent } = fakeDb([{ error: { code: "42501", message: "permission denied" } }]);
    await expect(saveNotes(db, campaign, "ja", adaptation)).rejects.toThrow("Could not save the language notes");
    expect(sent).toHaveLength(1);
  });

  it("fails when even the row without notes cannot be saved", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { db } = fakeDb([
      { error: { code: "23514", message: "violates check constraint" } },
      { error: { code: "23503", message: "foreign key" } },
    ]);
    await expect(saveNotes(db, campaign, "ja", adaptation)).rejects.toThrow("Could not save the language notes");
  });
});
