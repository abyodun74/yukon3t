import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SCROLL_TOP_EXIT_RATIO,
  SCROLL_TOP_MIN_PX,
  SCROLL_TOP_RETURN_MAX_MS,
  fabTap,
  nextFabMode,
  scrollTopBehavior,
  scrollTopReturnDone,
  scrollTopThreshold,
} from "./scroll-top-fab";
import { SUPPORTED_LOCALES as LOCALES } from "./i18n/locales";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

describe("scrollTopThreshold", () => {
  it("is one screen height, never below the minimum", () => {
    expect(scrollTopThreshold(800)).toBe(800);
    expect(scrollTopThreshold(300)).toBe(SCROLL_TOP_MIN_PX);
    expect(scrollTopThreshold(0)).toBe(SCROLL_TOP_MIN_PX);
    expect(scrollTopThreshold(Number.NaN)).toBe(SCROLL_TOP_MIN_PX);
    expect(scrollTopThreshold(-5)).toBe(SCROLL_TOP_MIN_PX);
  });
});

describe("nextFabMode", () => {
  const vh = 800;

  it("stays create at the top and anywhere above one screen", () => {
    expect(nextFabMode("create", 0, vh)).toBe("create");
    expect(nextFabMode("create", 799, vh)).toBe("create");
    expect(nextFabMode("create", -40, vh)).toBe("create"); // iOS overscroll
    expect(nextFabMode("create", Number.NaN, vh)).toBe("create");
  });

  it("switches to top once a screen down", () => {
    expect(nextFabMode("create", 800, vh)).toBe("top");
    expect(nextFabMode("create", 20000, vh)).toBe("top");
  });

  it("only leaves top below the exit ratio (no flicker at the edge)", () => {
    const exit = 800 * SCROLL_TOP_EXIT_RATIO;
    expect(nextFabMode("top", 790, vh)).toBe("top");
    expect(nextFabMode("top", exit, vh)).toBe("top");
    expect(nextFabMode("top", exit - 1, vh)).toBe("create");
    expect(nextFabMode("top", 0, vh)).toBe("create");
  });

  it("a short page that never scrolls a screen keeps create", () => {
    for (let y = 0; y < SCROLL_TOP_MIN_PX; y += 37) expect(nextFabMode("create", y, 200)).toBe("create");
  });
});

describe("fabTap", () => {
  it("in top mode always scrolls to top, whatever the actions", () => {
    expect(fabTap({ mode: "top", actionCount: 1 })).toBe("scroll-top");
    expect(fabTap({ mode: "top", actionCount: 3 })).toBe("scroll-top");
  });
  it("at the top keeps the old behaviour", () => {
    expect(fabTap({ mode: "create", actionCount: 1 })).toBe("primary");
    expect(fabTap({ mode: "create", actionCount: 2 })).toBe("toggle-stack");
  });
});

describe("scrollTopBehavior", () => {
  it("honours prefers-reduced-motion", () => {
    expect(scrollTopBehavior(true)).toBe("auto");
    expect(scrollTopBehavior(false)).toBe("smooth");
  });
});

describe("scrollTopReturnDone", () => {
  it("ends at the top or after the time limit", () => {
    expect(scrollTopReturnDone({ scrollTop: 0, startedAt: 0, now: 10 })).toBe(true);
    expect(scrollTopReturnDone({ scrollTop: 400, startedAt: 0, now: 10 })).toBe(false);
    expect(scrollTopReturnDone({ scrollTop: 400, startedAt: 0, now: SCROLL_TOP_RETURN_MAX_MS })).toBe(true);
  });
});

describe("source guards", () => {
  it("every locale names the back-to-top button", () => {
    for (const locale of LOCALES) {
      const src = read(`src/lib/i18n/${locale}/shell.ts`);
      expect(src, locale).toMatch(/quickActions: \{[^}]*backToTop: "[^"]+"/);
    }
  });

  it("ScrollFab labels the arrow from the dictionary and keeps one fixed button size", () => {
    const src = read("src/components/scroll-fab.tsx");
    expect(src).toContain("t.quickActions.backToTop");
    expect(src).toContain("useScrollTopMode(scrollContainerId)");
    expect(src).toContain("fabTap(");
    expect(src).toMatch(/"flex h-14 w-14 items-center justify-center rounded-full/);
    expect(src).toContain("motion-reduce:transition-none");
  });

  it("every floating create button goes through ScrollFab", () => {
    const fabs = [
      "src/components/home-quick-actions.tsx",
      "src/components/messages-quick-actions.tsx",
      "src/components/circles-new-fab.tsx",
      "src/components/circle-post-fab.tsx",
      "src/components/profile-post-fab.tsx",
      "src/components/connections-find-people-fab.tsx",
    ];
    for (const file of fabs) expect(read(file), file).toContain("<ScrollFab");
  });
});
