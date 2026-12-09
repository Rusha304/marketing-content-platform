import { describe, expect, it } from "vitest";
import { postsDone, shownStage } from "@/lib/campaigns/stages";

// The progress panel and badge of a campaign written again: it starts from
// its last run, whose posts and "ready" are about to be replaced.

describe("shownStage", () => {
  it("reads a generating campaign still marked ready as writing, so no step is ticked early", () => {
    expect(shownStage("generating", "ready")).toBe("writing");
  });
  it("keeps the stage a run is in", () => {
    for (const stage of ["writing", "written", "designing", "reviewing", "polishing"] as const) expect(shownStage("generating", stage)).toBe(stage);
    expect(shownStage("ready", "ready")).toBe("ready");
  });
  it("falls back when no stage is stored", () => {
    expect(shownStage("generating", null)).toBe("writing");
    expect(shownStage("ready", undefined)).toBe("ready");
  });
});

describe("postsDone", () => {
  it("counts none of the last run's posts while the new run writes or waits for a pick", () => {
    expect(postsDone("generating", "writing", 8)).toBe(0);
    expect(postsDone("generating", "written", 8)).toBe(0);
  });
  it("counts the posts shown once the run designs, reviews or polishes, and when it is done", () => {
    expect(postsDone("generating", "designing", 3)).toBe(3);
    expect(postsDone("generating", "reviewing", 5)).toBe(5);
    expect(postsDone("ready", "ready", 8)).toBe(8);
  });
});
