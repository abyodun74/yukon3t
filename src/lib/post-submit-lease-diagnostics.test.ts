import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LATE_TIMER_MS,
  createAttemptController,
  durationBucket,
  overrunBucket,
  type AttemptBodyResult,
  type VisibilitySource,
} from "@/lib/post-submit-attempt";
import { leaseTimeoutFields } from "@/lib/media-upload-diagnostics";
import { submitCreatePost } from "@/lib/post-create-client";

// The lease-timeout report (Sentry "media_upload_failed:post:timeout:timeout"): where the attempt was, how long it ran
// against its lease, whether the page was hidden and for how long, online, and whether the lease timer fired late.

let n = 0;
const key = () => `key-${++n}-xxxxxxxx`;

function fakeVisibility(hidden = false) {
  const listeners = new Set<() => void>();
  let isHidden = hidden;
  const source: VisibilitySource = {
    isHidden: () => isHidden,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return {
    source,
    listeners,
    set(h: boolean) {
      isHidden = h;
      listeners.forEach((l) => l());
    },
  };
}

const never = () => new Promise<AttemptBodyResult<string>>(() => {});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => vi.useRealTimers());

describe("lease-timeout diagnostics", () => {
  it("a timer on time, page visible, online: reports the phase and buckets", async () => {
    const vis = fakeVisibility();
    const c = createAttemptController({ visibility: vis.source, isOnline: () => true });
    const t = c.begin({ fingerprint: "a", leaseMs: 180_000, newKey: key })!;
    const run = c.execute(t, ({ setPhase }) => {
      setPhase("collect-uploads");
      return never();
    });
    await vi.advanceTimersByTimeAsync(180_000);
    const r = await run;
    expect(r).toMatchObject({ status: "failed", failure: { step: "timeout", code: "timeout", outcome: "unknown" } });
    if (r.status !== "failed") throw new Error();
    expect(r.diagnostics).toEqual({
      phase: "collect-uploads",
      elapsed: "3-10m",
      lease: "3-10m",
      overrun: "<1s",
      timerLate: "no",
      hiddenDuring: "no",
      hiddenFor: "0",
      hiddenAtTimeout: "no",
      online: "yes",
    });
    expect(vis.listeners.size).toBe(0); // its listener is removed
  });

  it("a timer that fires late (app suspended) and a hidden page are reported", async () => {
    const vis = fakeVisibility();
    let fire!: () => void;
    let clock = 0;
    const c = createAttemptController({
      now: () => clock,
      setTimer: (fn) => ((fire = fn), 1),
      clearTimer: () => {},
      visibility: vis.source,
      isOnline: () => false,
    });
    const t = c.begin({ fingerprint: "a", leaseMs: 180_000, newKey: key })!;
    const run = c.execute(t, never);
    clock = 10_000;
    vis.set(true); // backgrounded at 10s
    clock = 180_000 + 20 * 60_000; // the timer only runs once the app is back, 20 minutes late
    vis.set(false);
    fire();
    const r = await run;
    if (r.status !== "failed") throw new Error();
    expect(r.diagnostics).toMatchObject({
      phase: "start",
      elapsed: "10-30m",
      overrun: "5m+",
      timerLate: "yes",
      hiddenDuring: "yes",
      hiddenFor: "10-30m",
      hiddenAtTimeout: "no",
      online: "no",
    });
  });

  it("still hidden when the timer fires counts the open hidden span", async () => {
    const vis = fakeVisibility(true);
    const c = createAttemptController({ visibility: vis.source, isOnline: () => null });
    const t = c.begin({ fingerprint: "a", leaseMs: 60_000, newKey: key })!;
    const run = c.execute(t, never);
    await vi.advanceTimersByTimeAsync(60_000);
    const r = await run;
    if (r.status !== "failed") throw new Error();
    expect(r.diagnostics).toMatchObject({ hiddenDuring: "yes", hiddenFor: "1-3m", hiddenAtTimeout: "yes", online: "unknown" });
  });

  it("reports each phase the body was in, reading a function phase at timeout time", async () => {
    for (const phase of ["upload-put", "upload-multipart", "frame-capture", "create-1", "create-2", "create-3+"]) {
      const c = createAttemptController({ visibility: null, isOnline: () => true });
      const t = c.begin({ fingerprint: phase, leaseMs: 1000, newKey: key })!;
      const run = c.execute(t, ({ setPhase }) => {
        setPhase(() => phase);
        return never();
      });
      await vi.advanceTimersByTimeAsync(1000);
      const r = await run;
      if (r.status !== "failed") throw new Error();
      expect(r.diagnostics?.phase).toBe(phase);
      expect(r.diagnostics?.hiddenDuring).toBe("unknown");
    }
  });

  it("create-N phases come from submitCreatePost's tries", async () => {
    const c = createAttemptController({ visibility: null, isOnline: () => true });
    const t = c.begin({ fingerprint: "c", leaseMs: 100_000, newKey: key })!;
    const run = c.execute(t, async ({ setPhase, signal }) => {
      await submitCreatePost(new FormData(), {
        signal,
        fetchImpl: (async () => {
          throw new Error("offline");
        }) as typeof fetch,
        sleep: () => new Promise(() => {}), // stuck in the backoff after try 1
        onTry: (n) => setPhase(`create-${n}`),
      });
      return { ok: true, value: "x" };
    });
    await vi.advanceTimersByTimeAsync(100_000);
    const r = await run;
    if (r.status !== "failed") throw new Error();
    expect(r.diagnostics?.phase).toBe("create-1");
  });

  it("never changes the attempt: a throwing phase, visibility or online read still times out normally", async () => {
    const bad: VisibilitySource = {
      isHidden: () => {
        throw new Error("x");
      },
      subscribe: () => {
        throw new Error("x");
      },
    };
    const c = createAttemptController({
      visibility: bad,
      isOnline: () => {
        throw new Error("x");
      },
    });
    const t = c.begin({ fingerprint: "a", leaseMs: 1000, newKey: key })!;
    const run = c.execute(t, ({ setPhase }) => {
      setPhase(() => {
        throw new Error("x");
      });
      return never();
    });
    await vi.advanceTimersByTimeAsync(1000);
    const r = await run;
    expect(r).toMatchObject({ status: "failed", failure: { step: "timeout", outcome: "unknown" } });
    expect(c.isLocked()).toBe(false);
    if (r.status === "failed" && r.diagnostics) {
      expect(r.diagnostics.phase).toBe("unknown");
      expect(r.diagnostics.online).toBe("unknown");
    }
  });

  it("a phase that isn't a short fixed word is reported as other", async () => {
    const c = createAttemptController({ visibility: null });
    const t = c.begin({ fingerprint: "a", leaseMs: 1000, newKey: key })!;
    const run = c.execute(t, ({ setPhase }) => {
      setPhase("https://media.example/post-video/u1/My Holiday.mp4");
      return never();
    });
    await vi.advanceTimersByTimeAsync(1000);
    const r = await run;
    if (r.status !== "failed") throw new Error();
    expect(r.diagnostics?.phase).toBe("other");
  });

  it("no diagnostics on any other failure, and the listener is removed on every path", async () => {
    const vis = fakeVisibility();
    const c = createAttemptController({ visibility: vis.source });
    const t = c.begin({ fingerprint: "a", leaseMs: 10_000, newKey: key })!;
    const r = await c.execute(t, async () => ({
      ok: false,
      failure: { step: "create", code: "server_error", outcome: "unknown" },
    }));
    expect(r.status === "failed" && r.diagnostics).toBeFalsy();
    expect(vis.listeners.size).toBe(0);
    const t2 = c.begin({ fingerprint: "a", leaseMs: 10_000, newKey: key })!;
    await c.execute(t2, async () => {
      throw new Error("boom");
    });
    expect(vis.listeners.size).toBe(0);
  });

  it("buckets", () => {
    expect(durationBucket(0)).toBe("0");
    expect(durationBucket(4_999)).toBe("<5s");
    expect(durationBucket(3 * 60_000)).toBe("3-10m");
    expect(durationBucket(2 * 60 * 60_000)).toBe("60m+");
    expect(overrunBucket(500)).toBe("<1s");
    expect(overrunBucket(LATE_TIMER_MS)).toBe("1-5s");
    expect(overrunBucket(LATE_TIMER_MS + 1)).toBe("5-30s");
  });
});

describe("leaseTimeoutFields (what reaches Sentry / PostHog)", () => {
  it("passes known keys with short bucket values only, prefixed", () => {
    expect(
      leaseTimeoutFields({
        phase: "upload-put",
        timerLate: "yes",
        hiddenFor: "<5s",
        online: "https://example.com/file name.mp4",
        fileName: "secret.mp4",
      }),
    ).toEqual({ lease_phase: "upload-put", lease_timerLate: "yes", lease_hiddenFor: "<5s" });
    expect(leaseTimeoutFields(null)).toEqual({});
  });
});
