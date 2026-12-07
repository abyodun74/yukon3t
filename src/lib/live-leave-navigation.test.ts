import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { FINISH_BACK_FALLBACK_MS } from "./finish-navigation";
import { leaveLiveRoom, liveLeaveTarget } from "./live-leave-navigation";
import { NAV_DEPTH_KEY, NAV_PREV_KEY } from "./nav-depth";

function fakeWindow(state: unknown, href = "https://yukon3t.com/live/l1") {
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
    for (const t of timers)
      if (!t.done && t.at <= now) {
        t.done = true;
        t.fn();
      }
  };
  return { win: win as unknown as Window, advance, popstate: () => [...listeners].forEach((fn) => fn()) };
}
const router = () => ({ back: vi.fn(), replace: vi.fn(), refresh: vi.fn(), push: vi.fn() });

describe("liveLeaveTarget", () => {
  it("is the page the room was opened from while something in-app is behind it", () => {
    expect(liveLeaveTarget(1, "/home")).toBe("/home");
    expect(liveLeaveTarget(3, "/circles/my-circle")).toBe("/circles/my-circle");
    expect(liveLeaveTarget(2, "/messages/c1?x=1")).toBe("/messages/c1?x=1");
  });
  it("is Home with nothing in-app behind it (deep link, push tap, reload after a replace)", () => {
    expect(liveLeaveTarget(0, null)).toBe("/home");
    expect(liveLeaveTarget(0, "/circles")).toBe("/home");
    expect(liveLeaveTarget(2, null)).toBe("/home");
  });
  it("never targets another live room, a flow page or an unsafe path", () => {
    for (const p of ["/live/l0", "/live", "/sign-in", "/onboarding", "/", "//evil.example", "/\\evil", "https://x.test/"]) {
      expect(liveLeaveTarget(1, p)).toBe("/home");
    }
  });
});

describe("leaveLiveRoom (history stacks)", () => {
  it("[home, live] -> steps back, leaving [home]; never pushes", () => {
    const r = router();
    const w = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/home" });
    leaveLiveRoom(r, w.win);
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.replace).not.toHaveBeenCalled();
    expect(r.push).not.toHaveBeenCalled();
    w.popstate();
    w.advance(0);
    expect(r.refresh).toHaveBeenCalled();
    w.advance(FINISH_BACK_FALLBACK_MS + 10);
    expect(r.replace).not.toHaveBeenCalled();
  });
  it("opened from a Circle -> steps back onto that Circle, not Home", () => {
    const r = router();
    const w = fakeWindow({ [NAV_DEPTH_KEY]: 2, [NAV_PREV_KEY]: "/circles/my-circle" });
    leaveLiveRoom(r, w.win);
    expect(r.back).toHaveBeenCalledTimes(1);
    expect(r.replace).not.toHaveBeenCalled();
  });
  it("deep link / nothing behind -> the room is REPLACED with Home", () => {
    const r = router();
    const w = fakeWindow({ [NAV_DEPTH_KEY]: 0 });
    leaveLiveRoom(r, w.win);
    expect(r.back).not.toHaveBeenCalled();
    expect(r.replace).toHaveBeenCalledWith("/home");
    expect(r.push).not.toHaveBeenCalled();
  });
  it("entry behind is another live room -> replace with Home", () => {
    const r = router();
    const w = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/live/other" });
    leaveLiveRoom(r, w.win);
    expect(r.back).not.toHaveBeenCalled();
    expect(r.replace).toHaveBeenCalledWith("/home");
  });
  it("a step back that never lands is replaced after the fallback delay (no stuck screen), once", () => {
    const r = router();
    const w = fakeWindow({ [NAV_DEPTH_KEY]: 1, [NAV_PREV_KEY]: "/home" });
    leaveLiveRoom(r, w.win);
    w.advance(FINISH_BACK_FALLBACK_MS + 1);
    expect(r.replace).toHaveBeenCalledTimes(1);
    expect(r.replace).toHaveBeenCalledWith("/home");
    w.advance(5000);
    expect(r.replace).toHaveBeenCalledTimes(1);
  });
});

describe("live room navigation source guards", () => {
  const room = readFileSync(join(__dirname, "../components/live-stream-room.tsx"), "utf8");
  const frame = readFileSync(join(__dirname, "../components/live-video-frame.tsx"), "utf8");
  it("no live leave/end path pushes a page", () => {
    expect(room).not.toMatch(/router\.push\(\s*["'`]\/home/);
    expect(room).not.toMatch(/router\.push\(/);
    expect(frame).not.toMatch(/router\.push\(/);
  });
  it("handleLeave runs the teardown before navigating, and navigates once through leaveLiveRoom", () => {
    const start = room.indexOf("async function handleLeave()");
    const body = room.slice(start, room.indexOf("// Hands the fullscreen/minimizable UI off"));
    expect(body.indexOf("endLiveStream(liveStreamId)")).toBeGreaterThan(-1);
    expect(body.indexOf("setActive(null)")).toBeGreaterThan(body.indexOf("endLiveStream(liveStreamId)"));
    expect(body.indexOf("leaveRoomOnce()")).toBeGreaterThan(body.indexOf("setActive(null)"));
    expect(room.match(/leaveLiveRoom\(/g)?.length).toBe(1);
    expect(room).toContain("leftRoomRef");
  });
  it("a stage-invite switch still stays on the page", () => {
    expect(room).toContain('if (!forInvite) leaveRoomOnce();');
  });
});
