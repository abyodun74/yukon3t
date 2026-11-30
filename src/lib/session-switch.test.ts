import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALL_PROMPT_TIMEOUT_MS,
  SESSION_ENDED_CONFIRM_MS,
  SESSION_LEAVE_TIMEOUT_MS,
  SESSION_UNREGISTER_WAIT_MS,
  createSessionSwitch,
  type Arrival,
  type OngoingSessionKind,
} from "@/lib/session-switch";
import { switchPromptText } from "@/lib/session-switch-text";
import { callsEn } from "@/lib/i18n/en/calls";

// "Do you want to end current session and answer?": the rules every arrival goes through (src/lib/session-switch.ts).

type Log = string[];

function setup() {
  const log: Log = [];
  let teardown: Promise<void> = Promise.resolve();
  const sw = createSessionSwitch({
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    waitForDailyTeardown: async () => {
      log.push("teardown:wait");
      await teardown;
      log.push("teardown:done");
    },
  });

  /** A session whose leave behaves like the real ones: it unregisters a little later (React commit / left-meeting). */
  function session(key: string, kind: OngoingSessionKind = "call", opts: { unregisterAfterMs?: number | null } = {}) {
    const state = { left: 0, registered: true };
    const unregister = sw.register({
      key,
      kind,
      leave: () => {
        state.left += 1;
        log.push(`leave:${key}`);
        const after = opts.unregisterAfterMs === undefined ? 20 : opts.unregisterAfterMs;
        if (after === null) return new Promise<void>(() => {}); // a leave that hangs and never ends the session
        setTimeout(() => {
          state.registered = false;
          unregister();
          log.push(`gone:${key}`);
        }, after);
        return undefined;
      },
    });
    return {
      state,
      endByItself() {
        state.registered = false;
        unregister();
      },
    };
  }

  function arrival(key: string, over: Partial<Arrival> = {}): Arrival {
    return {
      key,
      kind: "call",
      name: "Ana",
      keep: () => {
        log.push(`keep:${key}`);
      },
      join: () => {
        log.push(`join:${key}`);
      },
      ...over,
    };
  }

  return {
    sw,
    log,
    session,
    arrival,
    holdTeardown() {
      let release!: () => void;
      teardown = new Promise<void>((r) => (release = r));
      return () => release();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("an arrival with nothing else going", () => {
  it("proceeds at once, with no prompt", () => {
    const { sw, arrival, log } = setup();
    expect(sw.arrive(arrival("call:B"))).toBe("proceed");
    expect(sw.getState().phase).toBe("idle");
    expect(log).toEqual([]);
  });

  it("proceeds when the only session going is the arrival's own (a live viewer accepting that stream's stage invite)", () => {
    const { sw, session, arrival } = setup();
    session("live:L", "liveViewer");
    expect(sw.arrive(arrival("live:L", { kind: "liveInvite" }))).toBe("proceed");
  });
});

describe("Keep current session", () => {
  it("leaves the current session untouched and keeps (declines) the arrival", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("call:A");
    expect(sw.arrive(arrival("call:B"))).toBe("prompt");
    expect(sw.getState()).toMatchObject({ phase: "asking", arrival: { key: "call:B", name: "Ana" } });
    sw.keepCurrent();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(log).toEqual(["keep:call:B"]);
    expect(current.state).toEqual({ left: 0, registered: true });
    expect(sw.getState().phase).toBe("idle");
    expect(sw.hasOngoingSession()).toBe(true);
  });

  it("dismissing (Escape, back, backdrop all call keepCurrent) never ends anything, and a second dismiss is a no-op", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("live:L", "liveHost");
    sw.arrive(arrival("call:B"));
    sw.keepCurrent();
    sw.keepCurrent();
    await sw.endAndAnswer(); // a late tap on "End and answer" after the dialog closed
    await vi.advanceTimersByTimeAsync(10_000);
    expect(log).toEqual(["keep:call:B"]);
    expect(current.state.left).toBe(0);
  });

  it("is what happens when the prompt is left open past the ring's own lifetime", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("call:A");
    sw.arrive(arrival("call:B", { expiresInMs: CALL_PROMPT_TIMEOUT_MS }));
    await vi.advanceTimersByTimeAsync(CALL_PROMPT_TIMEOUT_MS - 1);
    expect(sw.getState().phase).toBe("asking");
    await vi.advanceTimersByTimeAsync(1);
    expect(sw.getState().phase).toBe("idle");
    expect(log).toEqual(["keep:call:B"]);
    expect(current.state.left).toBe(0);
  });
});

describe("End and answer", () => {
  it("leaves the current session through its own leave, waits until it is gone and Daily's destroy is done, then joins", async () => {
    const { sw, session, arrival, log, holdTeardown } = setup();
    session("call:A");
    const release = holdTeardown();
    sw.arrive(arrival("call:B", { stillAnswerable: async () => true }));
    const done = sw.endAndAnswer();
    expect(sw.getState()).toMatchObject({ phase: "leaving" });
    await vi.advanceTimersByTimeAsync(500);
    expect(log).toEqual(["leave:call:A", "gone:call:A", "teardown:wait"]);
    // Not joined while the old call object is still being destroyed: never two at once.
    release();
    await done;
    expect(log).toEqual(["leave:call:A", "gone:call:A", "teardown:wait", "teardown:done", "join:call:B"]);
    expect(sw.getState().phase).toBe("idle");
  });

  it("a double tap leaves once and joins once", async () => {
    const { sw, session, arrival, log } = setup();
    session("collab:C", "collab");
    sw.arrive(arrival("call:B"));
    const first = sw.endAndAnswer();
    const second = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(1_000);
    await Promise.all([first, second]);
    expect(log.filter((l) => l.startsWith("leave:"))).toEqual(["leave:collab:C"]);
    expect(log.filter((l) => l.startsWith("join:"))).toEqual(["join:call:B"]);
  });

  it("leaves every ongoing session (a voice room and an outgoing ring) before joining", async () => {
    const { sw, session, arrival, log } = setup();
    session("voice:V", "voiceRoom");
    session("outgoing:X", "outgoingCall");
    sw.arrive(arrival("call:B"));
    const done = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    const joinAt = log.indexOf("join:call:B");
    expect(joinAt).toBeGreaterThan(log.indexOf("gone:voice:V"));
    expect(joinAt).toBeGreaterThan(log.indexOf("gone:outgoing:X"));
  });

  it("leaves a session that replaced the one being left (an outgoing ring that connected meanwhile)", async () => {
    const { sw, session, arrival, log } = setup();
    const ring = { unregister: () => {} };
    ring.unregister = sw.register({
      key: "outgoing:X",
      kind: "outgoingCall",
      leave: () => {
        log.push("leave:outgoing:X");
        // The callee answered at that very moment: the ring becomes the call session instead.
        ring.unregister();
        session("call:X");
      },
    });
    sw.arrive(arrival("call:B"));
    const done = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(SESSION_UNREGISTER_WAIT_MS * 3);
    await done;
    expect(log).toContain("leave:call:X");
    expect(log.at(-1)).toBe("join:call:B");
    expect(sw.hasOngoingSession("call:B")).toBe(false);
  });

  it("if a session won't go, nothing is joined: the arrival is kept (declined) and a notice says so", async () => {
    const { sw, session, arrival, log } = setup();
    const stuck = session("live:L", "liveViewer", { unregisterAfterMs: null });
    sw.arrive(arrival("call:B"));
    const done = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync((SESSION_LEAVE_TIMEOUT_MS + SESSION_UNREGISTER_WAIT_MS) * 2 + 1_000);
    await done;
    expect(stuck.state.registered).toBe(true);
    expect(log).not.toContain("join:call:B");
    expect(log).toContain("keep:call:B");
    expect(sw.getState()).toEqual({ phase: "notice", notice: "leaveFailed", kind: "call" });
    sw.dismissNotice();
    expect(sw.getState().phase).toBe("idle");
  });

  it("a call that already stopped ringing is not worth ending anything for: the current session is kept", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("call:A");
    sw.arrive(arrival("call:B", { stillAnswerable: async () => false }));
    await sw.endAndAnswer();
    expect(current.state.left).toBe(0);
    expect(log).toEqual([]);
    expect(sw.getState()).toEqual({ phase: "notice", notice: "arrivalEndedKept", kind: "call" });
  });

  it("an unanswered status check (null, a throw, a hang) does not hold the switch up", async () => {
    const { sw, session, arrival, log } = setup();
    session("call:A");
    sw.arrive(arrival("call:B", { stillAnswerable: () => new Promise(() => {}) }));
    const done = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(log.at(-1)).toBe("join:call:B");
  });

  it("the call dying while the current session is being left: no join, and a notice", async () => {
    const { sw, session, arrival, log } = setup();
    session("call:A", "call", { unregisterAfterMs: 200 });
    sw.arrive(arrival("call:B"));
    const done = sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(50);
    sw.arrivalGone("call:B");
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(log).not.toContain("join:call:B");
    expect(sw.getState()).toEqual({ phase: "notice", notice: "arrivalEnded", kind: "call" });
  });
});

describe("while the prompt is open", () => {
  it("the caller cancelling (or the ring timing out) closes it and keeps the current session", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("call:A");
    sw.arrive(arrival("call:B"));
    sw.arrivalGone("call:B");
    expect(sw.getState().phase).toBe("idle");
    await sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(log).toEqual([]);
    expect(current.state.left).toBe(0);
  });

  it("a gone notice for some other call changes nothing", () => {
    const { sw, session, arrival } = setup();
    session("call:A");
    sw.arrive(arrival("call:B"));
    sw.arrivalGone("call:Z");
    expect(sw.pendingKey()).toBe("call:B");
  });

  it("the same arrival again (a double tap, CallKit's event and its queue) is ignored", () => {
    const { sw, session, arrival, log } = setup();
    session("call:A");
    expect(sw.arrive(arrival("call:B"))).toBe("prompt");
    expect(sw.arrive(arrival("call:B"))).toBe("ignored");
    expect(log).toEqual([]);
  });

  it("a second arrival replaces the question (the first is kept); a third during the switch is kept at once", async () => {
    const { sw, session, arrival, log } = setup();
    session("call:A");
    sw.arrive(arrival("call:B"));
    expect(sw.arrive(arrival("call:C", { name: "Bo" }))).toBe("prompt");
    expect(log).toEqual(["keep:call:B"]);
    expect(sw.getState()).toMatchObject({ phase: "asking", arrival: { key: "call:C", name: "Bo" } });
    const done = sw.endAndAnswer();
    expect(sw.arrive(arrival("call:D"))).toBe("kept");
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(log).toEqual(["keep:call:B", "keep:call:D", "leave:call:A", "gone:call:A", "teardown:wait", "teardown:done", "join:call:C"]);
  });

  it("the current session ending by itself answers the arrival without leaving anything", async () => {
    const { sw, session, arrival, log } = setup();
    const current = session("call:A");
    sw.arrive(arrival("call:B"));
    current.endByItself();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(current.state.left).toBe(0);
    expect(log.at(-1)).toBe("join:call:B");
  });
});

describe("a handover is not the current session ending by itself", () => {
  /** The user's own outgoing ring, which on connect unregisters a moment before the connected call registers. */
  function ringThatConnects(t: ReturnType<typeof setup>, callId: string) {
    const unregister = t.sw.register({ key: `outgoing:${callId}`, kind: "outgoingCall", leave: () => {} });
    return {
      connect(gapMs: number) {
        unregister();
        let call: ReturnType<typeof t.session> | null = null;
        const ready = new Promise<void>((resolve) => {
          setTimeout(() => {
            call = t.session(`call:${callId}`);
            resolve();
          }, gapMs);
        });
        return { ready, call: () => call };
      },
    };
  }

  for (const kind of ["call", "liveInvite"] as const) {
    it(`keeps the question open across an outgoing ring connecting (${kind} arriving); End and answer then leaves the new call`, async () => {
      const t = setup();
      const ring = ringThatConnects(t, "X");
      const key = kind === "call" ? "call:B" : "live:L";
      expect(t.sw.arrive(t.arrival(key, { kind }))).toBe("prompt");
      const handover = ring.connect(0);
      await vi.advanceTimersByTimeAsync(0);
      await handover.ready;
      await vi.advanceTimersByTimeAsync(5_000);
      // Not "ended by itself": nothing kept (no misleading notice), nothing joined, the question still open.
      expect(t.log).toEqual([]);
      expect(t.sw.getState()).toMatchObject({ phase: "asking", arrival: { key } });
      const done = t.sw.endAndAnswer();
      await vi.advanceTimersByTimeAsync(1_000);
      await done;
      expect(t.log).toEqual(["leave:call:X", "gone:call:X", "teardown:wait", "teardown:done", `join:${key}`]);
      expect(t.sw.hasOngoingSession(key)).toBe(false);
    });
  }

  it("a gap just under the confirm delay is still a handover", async () => {
    const t = setup();
    const ring = ringThatConnects(t, "X");
    t.sw.arrive(t.arrival("live:L", { kind: "liveInvite" }));
    ring.connect(SESSION_ENDED_CONFIRM_MS - 1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.log).toEqual([]);
    expect(t.sw.getState().phase).toBe("asking");
  });

  it("a session that really ended by itself still lets the arrival go ahead, after the confirm delay", async () => {
    const t = setup();
    const current = t.session("call:A");
    t.sw.arrive(t.arrival("live:L", { kind: "liveInvite" }));
    current.endByItself();
    await vi.advanceTimersByTimeAsync(SESSION_ENDED_CONFIRM_MS - 1);
    expect(t.sw.getState().phase).toBe("asking");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.log).toEqual(["teardown:wait", "teardown:done", "join:live:L"]);
    expect(current.state.left).toBe(0);
    expect(t.sw.getState().phase).toBe("idle");
  });

  it("a session appearing before the join after an end-by-itself (a slow handover) reopens the question; nothing is replaced", async () => {
    const t = setup();
    const ring = ringThatConnects(t, "X");
    // A status check that takes a while, so the switch is still under way when the connected call registers.
    t.sw.arrive(t.arrival("call:B", { stillAnswerable: () => new Promise((r) => setTimeout(() => r(true), 1_000)) }));
    ring.connect(SESSION_ENDED_CONFIRM_MS + 200);
    await vi.advanceTimersByTimeAsync(SESSION_ENDED_CONFIRM_MS + 1);
    expect(t.sw.getState().phase).toBe("leaving");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.log).toEqual([]);
    expect(t.sw.getState()).toMatchObject({ phase: "asking", arrival: { key: "call:B" } });
    const done = t.sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(5_000);
    await done;
    expect(t.log.filter((l) => l.startsWith("leave:") || l.startsWith("join:") || l.startsWith("keep:"))).toEqual([
      "leave:call:X",
      "join:call:B",
    ]);
  });

  it("a session appearing while Daily's teardown is awaited after an end-by-itself reopens the question too", async () => {
    const t = setup();
    const current = t.session("call:A");
    const release = t.holdTeardown();
    t.sw.arrive(t.arrival("live:L", { kind: "liveInvite" }));
    current.endByItself();
    await vi.advanceTimersByTimeAsync(SESSION_ENDED_CONFIRM_MS + 10);
    expect(t.log).toEqual(["teardown:wait"]);
    t.session("call:Y");
    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(t.log).toEqual(["teardown:wait", "teardown:done"]);
    expect(t.sw.getState()).toMatchObject({ phase: "asking", arrival: { key: "live:L" } });
  });

  it("after End and answer, a session appearing while Daily's teardown is awaited is left too before joining", async () => {
    const t = setup();
    t.session("call:A");
    let release = t.holdTeardown();
    t.sw.arrive(t.arrival("call:B"));
    const done = t.sw.endAndAnswer();
    await vi.advanceTimersByTimeAsync(500);
    expect(t.log).toEqual(["leave:call:A", "gone:call:A", "teardown:wait"]);
    t.session("call:Y");
    const first = release;
    release = t.holdTeardown();
    first();
    release();
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(t.log).toContain("gone:call:Y");
    expect(t.log.indexOf("join:call:B")).toBeGreaterThan(t.log.indexOf("gone:call:Y"));
    expect(t.log.filter((l) => l.startsWith("join:"))).toEqual(["join:call:B"]);
    expect(t.sw.hasOngoingSession("call:B")).toBe(false);
  });

  it("a reopened question that expired meanwhile is kept instead", async () => {
    const t = setup();
    const ring = ringThatConnects(t, "X");
    const release = t.holdTeardown();
    t.sw.arrive(t.arrival("call:B", { expiresInMs: 1_000 }));
    ring.connect(SESSION_ENDED_CONFIRM_MS + 100);
    await vi.advanceTimersByTimeAsync(2_000); // switching, waiting on teardown; the expiry passed meanwhile
    expect(t.sw.getState().phase).toBe("leaving");
    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(t.log).toEqual(["teardown:wait", "teardown:done", "keep:call:B"]);
    expect(t.sw.getState().phase).toBe("idle");
  });

  it("the confirm timer is cancelled when the question is answered, gone, replaced or times out", async () => {
    for (const resolve of ["keep", "gone", "replaced", "timeout", "endAndAnswer"] as const) {
      const t = setup();
      const current = t.session("call:A");
      t.sw.arrive(t.arrival("call:B", { expiresInMs: resolve === "timeout" ? 200 : undefined }));
      await vi.advanceTimersByTimeAsync(100);
      current.endByItself(); // the confirm timer starts: due 300 ms from now
      expect(t.sw.getState().phase).toBe("asking");
      if (resolve === "keep") t.sw.keepCurrent();
      if (resolve === "gone") t.sw.arrivalGone("call:B");
      if (resolve === "replaced") expect(t.sw.arrive(t.arrival("call:C"))).toBe("proceed");
      if (resolve === "timeout") await vi.advanceTimersByTimeAsync(100);
      const done = resolve === "endAndAnswer" ? t.sw.endAndAnswer() : Promise.resolve();
      await vi.advanceTimersByTimeAsync(5_000);
      await done;
      const joins = t.log.filter((l) => l.startsWith("join:"));
      expect(joins, resolve).toEqual(resolve === "endAndAnswer" ? ["join:call:B"] : []);
      expect(t.log.filter((l) => l === "keep:call:B").length, resolve).toBe(
        resolve === "gone" || resolve === "endAndAnswer" ? 0 : 1,
      );
    }
  });

  it("an arrival during the switch after an end-by-itself is still kept at once", async () => {
    const t = setup();
    const current = t.session("call:A");
    const release = t.holdTeardown();
    t.sw.arrive(t.arrival("call:B"));
    current.endByItself();
    await vi.advanceTimersByTimeAsync(SESSION_ENDED_CONFIRM_MS + 10);
    expect(t.sw.arrive(t.arrival("call:C"))).toBe("kept");
    release();
    await vi.advanceTimersByTimeAsync(100);
    expect(t.log).toEqual(["teardown:wait", "keep:call:C", "teardown:done", "join:call:B"]);
  });
});

describe("the prompt's wording", () => {
  it("asks the question, names who is calling, and warns a live host that ending it ends it for everyone", () => {
    const { sw, session, arrival } = setup();
    session("live:L", "liveHost");
    sw.arrive(arrival("call:B", { video: true }));
    const text = switchPromptText(sw.getState(), callsEn);
    expect(text.title).toBe("Do you want to end current session and answer?");
    expect(text.context).toBe("Incoming video call from Ana");
    expect(text.warning).toBe(callsEn.switchPrompt.hostWarning);
  });

  it("has no warning line when leaving ends nothing for anyone else", () => {
    for (const kind of ["call", "outgoingCall", "liveViewer", "collab", "voiceRoom"] as const) {
      const { sw, session, arrival } = setup();
      session("x:1", kind);
      sw.arrive(arrival("call:B"));
      expect(switchPromptText(sw.getState(), callsEn).warning, kind).toBeNull();
    }
  });

  it("uses the same question for a live stage invite, worded as an invitation", () => {
    const { sw, session, arrival } = setup();
    session("call:A");
    sw.arrive(arrival("live:L", { kind: "liveInvite", name: "Ola" }));
    const text = switchPromptText(sw.getState(), callsEn);
    expect(text.title).toBe(callsEn.switchPrompt.question);
    expect(text.context).toBe("Ola invited you to join a live stream");
  });
});
