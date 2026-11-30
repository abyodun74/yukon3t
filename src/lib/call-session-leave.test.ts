import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CALL_SESSION_LEAVE_WAIT_MS, leaveCallSession } from "@/lib/call-session-leave";
import { createSessionSwitch } from "@/lib/session-switch";
import { createFakeDaily } from "@/lib/testing/fake-daily";
import { trackDailyDestroy, waitForPendingDailyDestroys } from "@/lib/call-prewarm";

// "End and answer" leaves the call UI's current session exactly like its own Leave / Hang up (call-session-leave.ts),
// and the arriving call is only joined once the old Daily instance is gone (call-prewarm.ts + session-switch.ts).

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** CallSessionProvider's finishSession in miniature: onLeave once, then the session is gone. */
function provider(key: string) {
  const calls: string[] = [];
  let current: string | null = key;
  return {
    calls,
    isCurrent: () => current === key,
    finish: (k: string) => {
      if (current !== k) return;
      current = null;
      calls.push(`onLeave:${k}`, `endSession:${k}`);
    },
    /** What GlobalCallFrame does on Daily's "left-meeting". */
    leftMeeting: () => {
      if (current !== key) return;
      current = null;
      calls.push(`onLeave:${key}`, `endSession:${key}`);
    },
  };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("leaveCallSession", () => {
  it("ends a 1:1 / group call directly, like its Hang up (onLeave: endCallDurably and the other side told)", async () => {
    const p = provider("call:A");
    const dailyCall = { leave: vi.fn() };
    await leaveCallSession({ key: "call:A", renderer: "direct", dailyCall, isCurrent: p.isCurrent, finish: p.finish, wait });
    expect(p.calls).toEqual(["onLeave:call:A", "endSession:call:A"]);
    // Not through Daily's leave(): DirectCallFrame would take that "left-meeting" as a drop to reconnect from.
    expect(dailyCall.leave).not.toHaveBeenCalled();
  });

  it("leaves a live stream / Collab through Daily's leave(), whose left-meeting runs the session's onLeave once", async () => {
    const p = provider("live:L");
    const dailyCall = { leave: vi.fn(() => setTimeout(p.leftMeeting, 300)) };
    const done = leaveCallSession({ key: "live:L", renderer: "custom", dailyCall, isCurrent: p.isCurrent, finish: p.finish, wait });
    await vi.advanceTimersByTimeAsync(CALL_SESSION_LEAVE_WAIT_MS * 2);
    await done;
    expect(dailyCall.leave).toHaveBeenCalledTimes(1);
    expect(p.calls).toEqual(["onLeave:live:L", "endSession:live:L"]);
  });

  it("a leave() that never reports back still ends the session, by the same onLeave, after a bounded wait", async () => {
    const p = provider("collab:C");
    const dailyCall = { leave: vi.fn(() => new Promise(() => {})) };
    const done = leaveCallSession({ key: "collab:C", renderer: "prebuilt", dailyCall, isCurrent: p.isCurrent, finish: p.finish, wait });
    await vi.advanceTimersByTimeAsync(CALL_SESSION_LEAVE_WAIT_MS - 100);
    expect(p.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    await done;
    expect(p.calls).toEqual(["onLeave:collab:C", "endSession:collab:C"]);
    // A late left-meeting after that runs nothing twice.
    p.leftMeeting();
    expect(p.calls).toHaveLength(2);
  });

  it("with no call object yet, and with leave() throwing, ends it directly", async () => {
    for (const dailyCall of [null, { leave: () => { throw new Error("not joined"); } }]) {
      const p = provider("live:L");
      const done = leaveCallSession({ key: "live:L", renderer: "custom", dailyCall, isCurrent: p.isCurrent, finish: p.finish, wait });
      await vi.advanceTimersByTimeAsync(CALL_SESSION_LEAVE_WAIT_MS + 100);
      await done;
      expect(p.calls).toEqual(["onLeave:live:L", "endSession:live:L"]);
    }
  });

  it("does nothing for a session that is no longer the one shown", async () => {
    const p = provider("call:A");
    p.finish("call:A");
    await leaveCallSession({ key: "call:A", renderer: "direct", dailyCall: null, isCurrent: p.isCurrent, finish: p.finish, wait });
    expect(p.calls).toHaveLength(2);
  });
});

describe("End and answer against daily-js's one-instance rule", () => {
  it("the new call's object is only created after the old one is destroyed: never two at once", async () => {
    vi.useRealTimers();
    const daily = createFakeDaily();
    const old = daily.createCallObject();
    await old.join({});
    expect(old.micOn && old.camOn).toBe(true);

    const sw = createSessionSwitch({
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      waitForDailyTeardown: waitForPendingDailyDestroys,
    });
    const p = provider("call:A");
    const unregister = sw.register({
      key: "call:A",
      kind: "call",
      leave: () =>
        leaveCallSession({
          key: "call:A",
          renderer: "direct",
          dailyCall: null,
          isCurrent: p.isCurrent,
          finish: (k) => {
            p.finish(k);
            // The call UI unmounts on the next commit: its frame's cleanup destroys the call object (tracked), and
            // the provider unregisters the session.
            setTimeout(() => {
              void trackDailyDestroy(old.destroy());
              unregister();
            }, 5);
          },
          wait,
        }),
    });

    let created: ReturnType<typeof daily.createCallObject> | null = null;
    sw.arrive({
      key: "call:B",
      kind: "call",
      name: "Ana",
      keep: () => {},
      join: () => {
        // Throws "Duplicate DailyIframe instances are not allowed" if the old one were still registered.
        created = daily.createCallObject();
      },
    });
    await sw.endAndAnswer();
    expect(p.calls).toEqual(["onLeave:call:A", "endSession:call:A"]);
    expect(old.destroyed).toBe(true);
    expect(old.micOn || old.camOn).toBe(false);
    expect(created).not.toBeNull();
    expect(daily.created.filter((c) => !c.destroyed)).toHaveLength(1);
  });
});
