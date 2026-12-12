import { describe, expect, it } from "vitest";
import { revealFocusTarget } from "@/lib/gift-reveal-focus";

// Order in the DOM: text column (0-2: Send, Replay, Play), then toggle (3), mute (4), close (5).
describe("revealFocusTarget", () => {
  const artOnly = [false, false, false, true, true, true];
  const textShown = [true, true, true, true, true, true];

  it("art-only: Tab from Close wraps to the toggle, never into the hidden column", () => {
    expect(revealFocusTarget(artOnly, 5, false)).toBe(3);
  });
  it("art-only: Shift+Tab from the toggle wraps to Close", () => {
    expect(revealFocusTarget(artOnly, 3, true)).toBe(5);
  });
  it("art-only: Tab between reachable controls is left to the browser", () => {
    expect(revealFocusTarget(artOnly, 3, false)).toBeNull();
    expect(revealFocusTarget(artOnly, 4, true)).toBeNull();
  });
  it("art-only: focus that is not on a reachable control is pulled in", () => {
    expect(revealFocusTarget(artOnly, -1, false)).toBe(3);
  });
  it("text shown: wraps over the whole list", () => {
    expect(revealFocusTarget(textShown, 5, false)).toBe(0);
    expect(revealFocusTarget(textShown, 0, true)).toBe(5);
  });
  it("nothing reachable: no target", () => {
    expect(revealFocusTarget([false, false], 0, false)).toBeNull();
  });
});
