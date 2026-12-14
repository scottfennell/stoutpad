import { describe, expect, it } from "vitest";
import { dateKey, humanDateLabel, parseDateKey } from "./date-label.js";

describe("date-label", () => {
  it("keys a date by its local calendar day", () => {
    expect(dateKey(new Date(2026, 11, 11))).toBe("2026-12-11");
    expect(dateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(dateKey(new Date(2026, 8, 9))).toBe("2026-09-09");
  });

  it("pads single-digit months and days", () => {
    expect(dateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(dateKey(new Date(2026, 10, 30))).toBe("2026-11-30");
  });

  it("parses a well-formed key", () => {
    expect(parseDateKey("2026-12-11")).toEqual({
      year: 2026,
      month: 12,
      day: 11,
    });
  });

  it("rejects malformed keys", () => {
    expect(parseDateKey("not-a-date")).toBeNull();
    expect(parseDateKey("2026-13-01")).toBeNull();
    expect(parseDateKey("2026-12-32")).toBeNull();
    expect(parseDateKey("2026-1-1")).toBeNull();
  });

  it("labels a day the way the journal does", () => {
    expect(humanDateLabel("2026-12-11")).toBe("December 11, 2026");
    expect(humanDateLabel("2026-01-05")).toBe("January 5, 2026");
  });

  it("returns a malformed key unchanged", () => {
    expect(humanDateLabel("not-a-date")).toBe("not-a-date");
  });
});
