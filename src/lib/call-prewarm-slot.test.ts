import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// daily-js's real one-instance rule (src/lib/testing/fake-daily.ts), with createCallObject spied on.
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

const {
  PREWARM_SLOT_BUSY,
  createCallObjectWhenReady,
  dailySlotDiagnostics,
  isPrewarmSlotBusy,
  noteCallSessionKind,
  prewarmCall,
  takePrewarmedCall,
  trackDailyDestroy,
} = await import("@/lib/call-prewarm");
const options = { roomUrl: "https://example.daily.co/secret-room", token: "secret-token", type: "VIDEO" as const };
const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(async () => {
  await import("@daily-co/daily-js");
  fake.daily.reset();
  fake.createCallObject.mockClear();
  // Optional-called so the slot test also runs (and fails for its own reason) against a call-prewarm without it.
  noteCallSessionKind?.(null);
});

describe("prewarmCall with Daily's one instance slot still taken", () => {
  it("rejects with prewarm_slot_busy without calling createCallObject, and never evicts", async () => {
    vi.useFakeTimers();
    try {
      // A live stream / Collab / other call holding the slot.
      const live = fake.daily.createCallObject();
      void live.join({});
      await vi.advanceTimersByTimeAsync(1);
      fake.createCallObject.mockClear();

      prewarmCall("call:busy", options);
      const outcome = takePrewarmedCall("call:busy")!.then(
        () => null,
        (err: unknown) => err,
      );
      await vi.advanceTimersByTimeAsync(20_000);
      const err = await outcome;
      // (Before: createCallObject was called and threw "Duplicate DailyIframe instances are not allowed".)
      expect(fake.createCallObject).not.toHaveBeenCalled();
      expect((err as Error).message).toBe("prewarm_slot_busy");
      expect(PREWARM_SLOT_BUSY).toBe("prewarm_slot_busy");
      expect(isPrewarmSlotBusy(err)).toBe(true);
      // The session that holds the slot is untouched.
      expect(live.destroyed).toBe(false);
      expect(live.state).toBe("joined-meeting");
      expect(live.micOn).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still waits for a destroy in flight, then prewarms normally", async () => {
    const old = fake.daily.createCallObject();
    void trackDailyDestroy(old.destroy());
    prewarmCall("call:after-destroy", options);
    await flush();
    await expect(takePrewarmedCall("call:after-destroy")).resolves.toMatchObject({ state: "joined-meeting" });
    expect(old.destroyed).toBe(true);
  });

  it("the cold start after a busy prewarm still evicts exactly as before", async () => {
    const stray = fake.daily.createCallObject();
    const call = await createCallObjectWhenReady(
      { createCallObject: fake.createCallObject, getCallInstance: fake.daily.getCallInstance } as never,
      () => false,
    );
    expect(stray.destroyed).toBe(true);
    expect(call).toBeTruthy();
  });
});

describe("dailySlotDiagnostics", () => {
  it("is fixed words and small numbers only", async () => {
    // Loads daily-js into call-prewarm's own reference (any prewarm or cold start does this).
    prewarmCall("call:diag", options);
    await flush();
    noteCallSessionKind("custom");
    noteCallSessionKind("direct");
    const d = dailySlotDiagnostics("caller");
    expect(d).toEqual({
      role: "caller",
      sessionKind: "direct",
      previousSessionKind: "live",
      existingInstance: "joined-meeting",
      pendingDestroys: 0,
    });
    const text = JSON.stringify(d);
    expect(text).not.toMatch(/daily\.co|secret|token|https?:/);
    void takePrewarmedCall("call:diag");
  });

  it("never throws, whatever the instance does", async () => {
    prewarmCall("call:diag2", options);
    await flush();
    const instance = fake.daily.getCallInstance()!;
    instance.meetingState = () => {
      throw new Error("boom");
    };
    expect(dailySlotDiagnostics(undefined)).toMatchObject({ role: "unknown", existingInstance: "unreadable" });
    instance.meetingState = () => "https://leak.example/room" as string;
    expect(dailySlotDiagnostics("callee").existingInstance).toBe("other");
    void takePrewarmedCall("call:diag2");
  });
});

describe("DirectCallFrame's prewarm failure report", () => {
  const source = readFileSync(path.join(import.meta.dirname, "../components/direct-call-frame.tsx"), "utf8");
  const branch = source.slice(source.indexOf("if (isPrewarmSlotBusy(err))"), source.indexOf("coldStart();\n        });"));

  it("records a breadcrumb for prewarm_slot_busy and still reports every other failure, then cold-starts", () => {
    expect(branch).toContain('recordBreadcrumb("call", PREWARM_SLOT_BUSY');
    expect(branch).toMatch(/} else \{[\s\S]*captureError\(err, \{[\s\S]*stage: "prewarm"[\s\S]*dailySlotDiagnostics\(role\)/);
  });

  it("adds the coarse context to the setup report", () => {
    expect(source).toMatch(/stage: "setup",[\s\S]{0,80}dailySlotDiagnostics\(role\)/);
  });
});
