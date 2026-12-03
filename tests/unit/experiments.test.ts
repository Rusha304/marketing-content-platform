import { describe, expect, it } from "vitest";
import { interleavedSlots } from "@/lib/analytics/experiments";
import { zonedParts } from "@/lib/calendar/time";

describe("suggested experiment slots", () => {
  const now = new Date("2026-12-02T03:00:00Z");

  it("give every arm the same hour and an equal share, taking turns", () => {
    const slots = interleavedSlots(["entertaining", "informative", "behind_the_scenes"], now, "Asia/Seoul", 19);
    expect(slots).toHaveLength(9);
    for (const slot of slots) expect(zonedParts(slot.at, "Asia/Seoul")).toMatchObject({ hour: 19, minute: 0 });
    const count = (type: string) => slots.filter((slot) => slot.type === type).length;
    expect([count("entertaining"), count("informative"), count("behind_the_scenes")]).toEqual([3, 3, 3]);
    // One a day, from tomorrow.
    const days = slots.map((slot) => zonedParts(slot.at, "Asia/Seoul").day);
    expect(new Set(days).size).toBe(9);
    expect(slots[0]!.at.getTime()).toBeGreaterThan(now.getTime());
    // No arm always goes first in a round.
    expect(new Set([slots[0]!.type, slots[3]!.type, slots[6]!.type]).size).toBe(3);
  });

  it("is empty without arms", () => {
    expect(interleavedSlots([], now, "UTC", 12)).toEqual([]);
  });
});
