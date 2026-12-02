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
    // 2:30 does not exist on 14 March 2027 in New York; it moves forward an hour, never back.
    expect(zonedToUtc("2027-03-14T02:30", "America/New_York")?.toISOString()).toBe("2027-03-14T07:30:00.000Z");
    // In Santiago the skipped hour is just after midnight: the post stays on the chosen day (01:30).
    expect(zonedToUtc("2026-09-06T00:30", "America/Santiago")?.toISOString()).toBe("2026-09-06T04:30:00.000Z");
    // A time that happens twice is the first one, as in the calendar.
    expect(zonedToUtc("2026-10-25T02:30", "Europe/Berlin")?.toISOString()).toBe("2026-10-25T00:30:00.000Z");
    expect(zonedToUtc("2027-11-07T01:30", "America/New_York")?.toISOString()).toBe("2027-11-07T05:30:00.000Z");
    expect(zonedToUtc("2027-03-14T03:30", "America/New_York")?.toISOString()).toBe("2027-03-14T07:30:00.000Z");
    expect(zonedToUtc("2027-11-07T00:30", "America/New_York")?.toISOString()).toBe("2027-11-07T04:30:00.000Z");
    expect(zonedToUtc("2027-11-07T03:30", "America/New_York")?.toISOString()).toBe("2027-11-07T08:30:00.000Z");
  });

  it("refuses what is not a date-time", () => {
    expect(zonedToUtc("tomorrow", "UTC")).toBeNull();
    expect(zonedToUtc("2027-02-31T10:00", "UTC")).toBeNull();
    expect(zonedToUtc("2027-02-10T24:00", "UTC")).toBeNull();
  });
});
