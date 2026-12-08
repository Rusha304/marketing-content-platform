import { describe, expect, it, vi } from "vitest";
import {
  drawFailures,
  drawUntilSettled,
  hasDrawFailure,
  postOfDrawing,
  setDrawFailure,
  subscribeDrawFailures,
  type DrawOutcome,
} from "@/components/campaigns/preview-drawing";

/** An attempt that answers with the given outcomes in turn, then the last one for ever. */
function answers(...outcomes: DrawOutcome[]) {
  let i = 0;
  return vi.fn(async () => outcomes[Math.min(i++, outcomes.length - 1)]!);
}

const always = () => true;
const pause = async () => {};

describe("drawUntilSettled", () => {
  it("stops once the post is drawn", async () => {
    const attempt = answers("failed", "busy", "done");
    await expect(drawUntilSettled({ attempt, wanted: always, online: always, pause, maxFailures: 8, maxClaimedFailures: 2 })).resolves.toBe("done");
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it("gives up after the set number of failures", async () => {
    const attempt = answers("failed");
    await expect(drawUntilSettled({ attempt, wanted: always, online: always, pause, maxFailures: 3, maxClaimedFailures: 2 })).resolves.toBe("gave_up");
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it("gives up after two broken drawings, though its own claim answers busy in between", async () => {
    // A render that throws every time: claimed and broke, then the page's own
    // claim holds the post (busy) until it lapses, then the same again.
    const attempt = answers("failed_claimed", "busy", "busy", "busy", "busy", "busy", "failed_claimed", "done");
    await expect(drawUntilSettled({ attempt, wanted: always, online: always, pause, maxFailures: 8, maxClaimedFailures: 2 })).resolves.toBe("gave_up");
    expect(attempt).toHaveBeenCalledTimes(7);
  });

  it("does not count another page holding the post as a failure", async () => {
    const attempt = answers("busy", "busy", "busy", "busy", "failed", "done");
    await expect(drawUntilSettled({ attempt, wanted: always, online: always, pause, maxFailures: 2, maxClaimedFailures: 2 })).resolves.toBe("done");
    expect(attempt).toHaveBeenCalledTimes(6);
  });

  it("spends no tries while offline", async () => {
    let offlineLooks = 3;
    const online = () => offlineLooks-- <= 0;
    const attempt = answers("done");
    await expect(drawUntilSettled({ attempt, wanted: always, online, pause, maxFailures: 1, maxClaimedFailures: 1 })).resolves.toBe("done");
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it("stops between tries once the page no longer shows the post", async () => {
    let looks = 2;
    const attempt = answers("busy");
    await expect(drawUntilSettled({ attempt, wanted: () => looks-- > 0, online: always, pause, maxFailures: 8, maxClaimedFailures: 2 })).resolves.toBe("left");
    expect(attempt).toHaveBeenCalledTimes(2);
  });
});

describe("draw failures", () => {
  it("tells listeners when a drawing gives up and when it is cleared, with a new map each time", () => {
    const listener = vi.fn();
    const stop = subscribeDrawFailures(listener);
    const before = drawFailures();
    const retry = vi.fn();
    setDrawFailure("post-1:2:0", retry);
    expect(hasDrawFailure("post-1:2:0")).toBe(true);
    expect(drawFailures()).not.toBe(before);
    expect(drawFailures().get("post-1:2:0")).toBe(retry);
    setDrawFailure("post-1:2:0", null);
    expect(hasDrawFailure("post-1:2:0")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("does not wake listeners when clearing a drawing that never failed", () => {
    const listener = vi.fn();
    const stop = subscribeDrawFailures(listener);
    const before = drawFailures();
    setDrawFailure("never:0:0", null);
    expect(listener).not.toHaveBeenCalled();
    expect(drawFailures()).toBe(before);
    stop();
  });

  it("names the post a drawing key belongs to", () => {
    expect(postOfDrawing("3f1c2b9e-0000-4000-8000-000000000000:4:1")).toBe("3f1c2b9e-0000-4000-8000-000000000000");
  });
});
