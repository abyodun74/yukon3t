import { beforeEach, describe, expect, it, vi } from "vitest";

// daily-js's real rules (src/lib/testing/fake-daily.ts), incl. its "WebRTC not supported or suppressed" throw.
const fake = vi.hoisted(() => ({
  daily: null as unknown as ReturnType<typeof import("@/lib/testing/fake-daily").createFakeDaily>,
  createCallObject: null as unknown as ReturnType<typeof vi.fn>,
}));
vi.mock("@daily-co/daily-js", async () => {
  const { createFakeDaily } = await import("@/lib/testing/fake-daily");
  fake.daily = createFakeDaily();
  fake.createCallObject = vi.fn(fake.daily.createCallObject);
  return { default: { createCallObject: fake.createCallObject, getCallInstance: fake.daily.getCallInstance } };
});

const { createCallObjectWhenReady, prewarmCall, takePrewarmedCall, CALL_OBJECT_CREATE_ATTEMPTS } = await import(
  "@/lib/call-prewarm"
);
const { WebRtcUnavailableError, isWebRtcUnavailable } = await import("@/lib/webrtc-support");

const statics = () => ({ createCallObject: fake.createCallObject, getCallInstance: fake.daily.getCallInstance }) as never;

beforeEach(async () => {
  await import("@daily-co/daily-js");
  fake.daily.reset();
  fake.createCallObject.mockClear();
  vi.useRealTimers();
});

describe("createCallObjectWhenReady on a device without WebRTC", () => {
  it("throws WebRtcUnavailableError at once: one createCallObject, no retries, no backoff", async () => {
    fake.daily.options.webRtcSuppressed = true;
    vi.useFakeTimers();
    try {
      let settled: unknown = "pending";
      const run = createCallObjectWhenReady(statics(), () => false).then(
        () => "resolved",
        (err: unknown) => err,
      );
      void run.then((v) => (settled = v));
      // Only microtasks: a retry would need a backoff timer to fire, and no timer is advanced here.
      for (let i = 0; i < 20; i++) await Promise.resolve();
      expect(settled).toBeInstanceOf(WebRtcUnavailableError);
      expect(isWebRtcUnavailable(settled)).toBe(true);
      expect((settled as Error).cause).toBeInstanceOf(Error);
      expect(fake.createCallObject).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still retries any other refusal (the duplicate-instance race), so only this error skips the retries", async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const flaky = vi.fn(() => {
        calls += 1;
        if (calls < CALL_OBJECT_CREATE_ATTEMPTS) throw new Error("Duplicate DailyIframe instances are not allowed");
        return fake.daily.createCallObject();
      });
      const run = createCallObjectWhenReady(
        { createCallObject: flaky, getCallInstance: () => undefined } as never,
        () => false,
      );
      await vi.runAllTimersAsync();
      await expect(run).resolves.toBeTruthy();
      expect(flaky).toHaveBeenCalledTimes(CALL_OBJECT_CREATE_ATTEMPTS);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("prewarmCall on a device without WebRTC", () => {
  it("rejects quietly with WebRtcUnavailableError (speculative: no call object, nothing live, no unhandled rejection)", async () => {
    fake.daily.options.webRtcSuppressed = true;
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      prewarmCall("call:lockdown", { roomUrl: "https://example.daily.co/room", token: "t", type: "VIDEO", muted: true });
      const adopted = takePrewarmedCall("call:lockdown");
      expect(adopted).toBeDefined();
      const err = await adopted!.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(WebRtcUnavailableError);
      expect(isWebRtcUnavailable(err)).toBe(true);
      expect(fake.daily.created).toHaveLength(0);
      expect(fake.daily.live()).toHaveLength(0);
      await new Promise((r) => setTimeout(r, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
