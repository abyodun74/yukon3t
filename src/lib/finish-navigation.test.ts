import { describe, expect, it, vi } from "vitest";
import { FINISH_BACK_FALLBACK_MS, finishFormAt } from "./finish-navigation";
import { NAV_DEPTH_KEY, NAV_PREV_KEY } from "./nav-depth";

function fakeWindow(state: unknown, href = "https://yukon3t.com/circles/new?parent=main") {
  const listeners = new Set<() => void>();
  const timers: Array<{ id: number; fn: () => void; at: number; done: boolean }> = [];
  let now = 0;
  let nextId = 1;
  const win = {
    history: { state },
    location: { href },
    addEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      if (type === "popstate") listeners.delete(fn);
    },
    setTimeout: (fn: () => void, ms = 0) => {
      const id = nextId++;
      timers.push({ id, fn, at: now + ms, done: false });
      return id;
    },
    clearTimeout: (id: number) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.done = true;
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const t of timers) if (!t.done && t.at <= now) {
      t.done = true;
      t.fn();
    }
  };
  const popstate = () => [...listeners].forEach((fn) => fn());
  return { win: win as never, advance, popstate, listeners, location: win.location };
}

const router = () => ({ back: vi.fn(), replace: vi.fn(), refresh: vi.fn() });

describe("finishFormAt", () => {
  it("opened from the main Circle: steps back (no second copy), then refreshes it", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 2, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.replace).not.toHaveBeenCalled();
    f.location.href = "https://yukon3t.com/circles/main";
    f.popstate();
    f.advance(0);
    expect(r.refresh).toHaveBeenCalledTimes(1);
    // The fallback is cancelled once the step landed.
    f.advance(FINISH_BACK_FALLBACK_MS * 2);
    expect(r.replace).not.toHaveBeenCalled();
    expect(f.listeners.size).toBe(0);
  });

  it("fresh load / deep link (nothing behind): replaces the form with the main Circle", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 0 });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(r.back).not.toHaveBeenCalled();
  });

  it("opened from another page: replaces", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles" });
    finishFormAt(r, "/circles/main", f.win);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(r.back).not.toHaveBeenCalled();
  });

  it("a back step that never lands falls back to a replace", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    f.advance(FINISH_BACK_FALLBACK_MS);
    expect(r.replace).toHaveBeenCalledWith("/circles/main");
    expect(f.listeners.size).toBe(0);
    // A late popstate does nothing more.
    f.popstate();
    f.advance(10);
    expect(r.refresh).not.toHaveBeenCalled();
  });

  it("no replace when the page already moved without a popstate being seen", () => {
    const r = router();
    const f = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/circles/main" });
    finishFormAt(r, "/circles/main", f.win);
    f.location.href = "https://yukon3t.com/circles/main";
    f.advance(FINISH_BACK_FALLBACK_MS);
    expect(r.replace).not.toHaveBeenCalled();
  });
});
