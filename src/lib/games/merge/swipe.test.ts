import { describe, expect, it } from "vitest";
import { MERGE_SWIPE_MIN_PX, keyDirection, swipeDirection } from "@/lib/games/merge/swipe";

describe("Merge swipe and keys", () => {
  it("needs a real swipe along one clear axis", () => {
    expect(swipeDirection(40, 2)).toBe("right");
    expect(swipeDirection(-40, 10)).toBe("left");
    expect(swipeDirection(5, 60)).toBe("down");
    expect(swipeDirection(-3, -60)).toBe("up");
    // Too short (a tap), or diagonal: nothing.
    expect(swipeDirection(MERGE_SWIPE_MIN_PX - 1, 0)).toBeNull();
    expect(swipeDirection(40, 38)).toBeNull();
    expect(swipeDirection(Number.NaN, 50)).toBeNull();
  });

  it("maps arrows and W A S D, nothing else", () => {
    expect(keyDirection("ArrowLeft")).toBe("left");
    expect(keyDirection("d")).toBe("right");
    expect(keyDirection("W")).toBe("up");
    expect(keyDirection("s")).toBe("down");
    expect(keyDirection("Enter")).toBeNull();
    expect(keyDirection("x")).toBeNull();
  });
});
