import { describe, expect, it } from "vitest";
import {
  classifyPostingTransport,
  clampRateWaitMs,
  DEFAULT_RATE_WAIT_MS,
  isTransientFailure,
  MAX_RATE_WAIT_MS,
  MIN_RATE_WAIT_MS,
  needsPersonToAct,
  retryAfterHeaderMs,
} from "@/lib/posting-outcome";

const res = (status: number, json: unknown, retryAfterMs?: number | null) => ({ kind: "response" as const, status, json, retryAfterMs });

describe("classifyPostingTransport", () => {
  it("2xx with error null is ok", () => {
    expect(classifyPostingTransport(res(200, { error: null, storyId: "s1" }))).toEqual({ type: "ok", json: { error: null, storyId: "s1" } });
  });

  it("a server verdict in a 2xx is final, with its own code", () => {
    expect(classifyPostingTransport(res(200, { error: "too_large" }))).toMatchObject({ type: "stop", code: "too_large" });
    expect(classifyPostingTransport(res(200, { error: "invalid", fields: ["title"] }))).toMatchObject({ type: "stop", code: "invalid" });
  });

  it("server_error in a 2xx and any 5xx / 408 / non-JSON are retried, never labelled network", () => {
    expect(classifyPostingTransport(res(200, { error: "server_error" }))).toEqual({ type: "retry", code: "server_error" });
    for (const status of [408, 500, 502, 503, 504]) {
      expect(classifyPostingTransport(res(status, { error: "server_error" }))).toEqual({ type: "retry", code: "server_error" });
    }
    expect(classifyPostingTransport(res(200, "<html>captive portal</html>"))).toEqual({ type: "retry", code: "server_error" });
    expect(classifyPostingTransport(res(502, null))).toEqual({ type: "retry", code: "server_error" });
  });

  it("a fetch rejection is network and our own timer is timeout", () => {
    expect(classifyPostingTransport({ kind: "network" })).toEqual({ type: "retry", code: "network" });
    expect(classifyPostingTransport({ kind: "timeout" })).toEqual({ type: "retry", code: "timeout" });
  });

  it("an abort by the caller stops", () => {
    expect(classifyPostingTransport({ kind: "aborted" })).toMatchObject({ type: "stop", code: "aborted" });
  });

  it("404 is a stale deployment and 401 is signed out; a 403 from the same-origin guard is its own code; all final", () => {
    expect(classifyPostingTransport(res(404, null))).toMatchObject({ type: "stop", code: "stale_deployment" });
    expect(classifyPostingTransport(res(401, { error: "unauthorized" }))).toMatchObject({ type: "stop", code: "unauthorized" });
    expect(classifyPostingTransport(res(403, { error: "forbidden" }))).toMatchObject({ type: "stop", code: "forbidden" });
    expect(needsPersonToAct("forbidden")).toBe(true);
  });

  it("rate_limited (429 or in a 2xx) waits, using retryAfterMs from the body or the header, clamped", () => {
    expect(classifyPostingTransport(res(429, { error: "rate_limited", retryAfterMs: 20_000 }))).toEqual({ type: "wait", waitMs: 20_000 });
    expect(classifyPostingTransport(res(429, null, 5_000))).toEqual({ type: "wait", waitMs: 5_000 });
    expect(classifyPostingTransport(res(200, { error: "rate_limited" }))).toEqual({ type: "wait", waitMs: DEFAULT_RATE_WAIT_MS });
    expect(classifyPostingTransport(res(429, { retryAfterMs: 999_999 }))).toEqual({ type: "wait", waitMs: MAX_RATE_WAIT_MS });
    expect(classifyPostingTransport(res(429, { retryAfterMs: 1 }))).toEqual({ type: "wait", waitMs: MIN_RATE_WAIT_MS });
  });

  it("a 4xx refusal with a code is final; 413 is too_large", () => {
    expect(classifyPostingTransport(res(400, { error: "invalid" }))).toMatchObject({ type: "stop", code: "invalid" });
    expect(classifyPostingTransport(res(413, null))).toMatchObject({ type: "stop", code: "too_large" });
  });
});

describe("helpers", () => {
  it("clampRateWaitMs falls back to the default for junk", () => {
    for (const v of [null, undefined, NaN, 0, -5, Infinity]) expect(clampRateWaitMs(v as number)).toBe(DEFAULT_RATE_WAIT_MS);
  });

  it("retryAfterHeaderMs reads seconds only", () => {
    expect(retryAfterHeaderMs("3")).toBe(3000);
    expect(retryAfterHeaderMs("Wed, 21 Oct 2026 07:28:00 GMT")).toBeNull();
    expect(retryAfterHeaderMs(null)).toBeNull();
    expect(retryAfterHeaderMs("0")).toBeNull();
  });

  it("needsPersonToAct and isTransientFailure", () => {
    expect(needsPersonToAct("stale_deployment")).toBe(true);
    expect(needsPersonToAct("unauthorized")).toBe(true);
    expect(needsPersonToAct("network")).toBe(false);
    expect(isTransientFailure("network")).toBe(true);
    expect(isTransientFailure("too_large")).toBe(false);
  });
});
