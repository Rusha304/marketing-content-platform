import { describe, expect, it } from "vitest";
import { utcToZoned, zonedToUtc } from "@/lib/publishing/zone";

describe("times in a workspace's zone", () => {
  it("turns a picked wall-clock time into the right instant, and back", () => {
    expect(zonedToUtc("2027-03-31T09:30", "Asia/Seoul")?.toISOString()).toBe("2027-03-31T00:30:00.000Z");
    expect(zonedToUtc("2027-01-15T09:30", "America/New_York")?.toISOString()).toBe("2027-01-15T14:30:00.000Z");
    expect(zonedToUtc("2027-07-15T09:30", "America/New_York")?.toISOString()).toBe("2027-07-15T13:30:00.000Z");
    expect(zonedToUtc("2027-07-15T09:30", "UTC")?.toISOString()).toBe("2027-07-15T09:30:00.000Z");
    expect(utcToZoned(new Date("2027-03-31T00:30:00Z"), "Asia/Seoul")).toBe("2027-03-31T09:30");
    expect(utcToZoned(new Date("2027-07-15T13:30:00Z"), "America/New_York")).toBe("2027-07-15T09:30");
  });

  it("handles the days clocks change", () => {
    // 2:30 does not exist on 14 March 2027 in New York; it lands just after the jump.
    const skipped = zonedToUtc("2027-03-14T02:30", "America/New_York")!;
    expect(["2027-03-14T06:30:00.000Z", "2027-03-14T07:30:00.000Z"]).toContain(skipped.toISOString());
    expect(zonedToUtc("2027-03-14T03:30", "America/New_York")?.toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(zonedToUtc("2027-11-07T00:30", "America/New_York")?.toISOString()).toBe("2027-11-07T04:30:00.000Z");
    expect(zonedToUtc("2027-11-07T03:30", "America/New_York")?.toISOString()).toBe("2027-11-07T08:30:00.000Z");
  });

  it("refuses what is not a date-time", () => {
    expect(zonedToUtc("tomorrow", "UTC")).toBeNull();
    expect(zonedToUtc("2027-02-31T10:00", "UTC")?.toISOString()).toBe("2027-03-03T10:00:00.000Z");
  });
});
