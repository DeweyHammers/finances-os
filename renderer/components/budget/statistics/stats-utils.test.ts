// @vitest-environment node
/**
 * The Statistics page's small pure helpers. So far: where the Month-to-Month
 * legend has to scroll to so that the row of a hovered slice is in view
 * (MonthlyPie → revealRow).
 */
import { describe, it, expect } from "vitest";
import { scrollTopToReveal } from "./stats-utils";

describe("scrollTopToReveal — bring one row of a scrolling list into view", () => {
  // A list 300px tall whose rows are 36px high.
  const list = (scrollTop: number, rowTop: number) => ({ scrollTop, viewHeight: 300, rowTop, rowHeight: 36 });

  it("leaves the list alone when the row is already fully visible", () => {
    expect(scrollTopToReveal(list(0, 0))).toBe(0);
    expect(scrollTopToReveal(list(100, 120))).toBe(100);
    // Exactly at the bottom edge still counts as visible.
    expect(scrollTopToReveal(list(100, 364))).toBe(100);
  });

  it("a row below the visible part comes to the bottom edge, with a little room", () => {
    // Row 700–736 in a list showing 0–300: its bottom (plus 4px) lands on the edge.
    expect(scrollTopToReveal(list(0, 700))).toBe(440);
    // Half hidden at the bottom is brought fully in, by the shortest move.
    expect(scrollTopToReveal(list(0, 280))).toBe(20);
  });

  it("a row above the visible part comes to the top edge, with a little room", () => {
    expect(scrollTopToReveal(list(400, 120))).toBe(116);
    // Half hidden at the top.
    expect(scrollTopToReveal(list(130, 120))).toBe(116);
  });

  it("never scrolls above the top of the list", () => {
    expect(scrollTopToReveal(list(200, 0))).toBe(0);
    expect(scrollTopToReveal({ scrollTop: 50, viewHeight: 300, rowTop: 2, rowHeight: 36 })).toBe(0);
  });

  it("the margin can be set", () => {
    expect(scrollTopToReveal({ ...list(0, 700), margin: 0 })).toBe(436);
  });
});
