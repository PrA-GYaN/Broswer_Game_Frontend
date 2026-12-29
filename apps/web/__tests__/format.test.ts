import { describe, expect, it } from "vitest";
import { formatDuration, formatRating, formatRatingChange } from "../lib/format.js";

describe("format", () => {
  it("shows ratings with one decimal, and no negative zero", () => {
    expect([0, -0.04, 12.345, -3.21].map(formatRating)).toEqual(["0.0", "0.0", "12.3", "−3.2"]);
  });
  it("shows a change that fits the two ratings shown", () => {
    expect(formatRatingChange(0, 2.61)).toBe("+2.6");
    expect(formatRatingChange(2.64, 1.36)).toBe("−1.2");
    expect(formatRatingChange(1.01, 1.02)).toBe("0.0");
  });
  it("shows a duration as minutes and seconds", () => {
    expect([0, 59_600, 180_000].map(formatDuration)).toEqual(["0:00", "1:00", "3:00"]);
  });
});
