import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CALL_ACCEPT_INTENT_KEY,
  CALL_ACCEPT_INTENT_TTL_MS,
  encodeCallAcceptIntent,
  parseCallAcceptIntent,
  saveCallAcceptIntent,
  takeCallAcceptIntent,
  usableCallAcceptIntent,
} from "./stale-call-accept";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

describe("call accept intent (pure)", () => {
  const now = 5_000_000;

  it("round-trips and rejects garbage", () => {
    expect(parseCallAcceptIntent(encodeCallAcceptIntent("u1", "c1", now))).toEqual({ v: 1, userId: "u1", callId: "c1", at: now, action: "accept" });
    expect(parseCallAcceptIntent(encodeCallAcceptIntent("u1", "c1", now, "decline"))?.action).toBe("decline");
    // Never anything but accept/decline (nothing else is ever carried).
    expect(parseCallAcceptIntent(JSON.stringify({ v: 1, userId: "u", callId: "c", at: 1, action: "join" }))).toBeNull();
    expect(parseCallAcceptIntent(JSON.stringify({ v: 1, userId: "u", callId: "c", at: 1 }))).toBeNull();
    expect(parseCallAcceptIntent(null)).toBeNull();
    expect(parseCallAcceptIntent("{")).toBeNull();
    expect(parseCallAcceptIntent(JSON.stringify({ v: 1, userId: "", callId: "c", at: 1 }))).toBeNull();
    expect(parseCallAcceptIntent(JSON.stringify({ v: 2, userId: "u", callId: "c", at: 1 }))).toBeNull();
  });

  it("is usable only by the same user, within its short expiry", () => {
    const intent = parseCallAcceptIntent(encodeCallAcceptIntent("u1", "c1", now));
    expect(usableCallAcceptIntent(intent, { userId: "u1", now: now + 1_000 })?.callId).toBe("c1");
    expect(usableCallAcceptIntent(intent, { userId: "u2", now: now + 1_000 })).toBeNull();
    expect(usableCallAcceptIntent(intent, { userId: "u1", now: now + CALL_ACCEPT_INTENT_TTL_MS })?.callId).toBe("c1");
    expect(usableCallAcceptIntent(intent, { userId: "u1", now: now + CALL_ACCEPT_INTENT_TTL_MS + 1 })).toBeNull();
    // A clock that went backwards is not trusted.
    expect(usableCallAcceptIntent(intent, { userId: "u1", now: now - 1 })).toBeNull();
  });

  it("expires well inside the 60s ring", () => {
    expect(CALL_ACCEPT_INTENT_TTL_MS).toBeLessThan(60_000);
  });
});

describe("call accept intent (storage)", () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => {
    storage = memoryStorage();
    vi.stubGlobal("sessionStorage", storage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("is read once: the first take returns it and removes it", () => {
    expect(saveCallAcceptIntent("u1", "c1")).toBe(true);
    expect(takeCallAcceptIntent("u1")?.callId).toBe("c1");
    expect(storage.map.has(CALL_ACCEPT_INTENT_KEY)).toBe(false);
    expect(takeCallAcceptIntent("u1")).toBeNull();
  });

  it("is removed even when another user reads it, and never handed to them", () => {
    saveCallAcceptIntent("u1", "c1");
    expect(takeCallAcceptIntent("u2")).toBeNull();
    expect(storage.map.has(CALL_ACCEPT_INTENT_KEY)).toBe(false);
  });

  it("is dropped once expired", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    saveCallAcceptIntent("u1", "c1");
    vi.setSystemTime(1_000_000 + CALL_ACCEPT_INTENT_TTL_MS + 1);
    expect(takeCallAcceptIntent("u1")).toBeNull();
  });

  it("reports a storage that refuses the write", () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {},
    });
    expect(saveCallAcceptIntent("u1", "c1")).toBe(false);
  });
});
