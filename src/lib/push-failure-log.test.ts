import { afterEach, describe, expect, it, vi } from "vitest";
import { failureCounts, logFcmFailures, logPushError } from "./push-failure-log";

const failed = (code?: string) => ({ success: false, error: code ? { code } : undefined });

describe("push failure logging", () => {
  afterEach(() => vi.restoreAllMocks());

  it("counts failures by code and ignores successes", () => {
    const result = { responses: [{ success: true }, failed("messaging/a"), failed("messaging/a"), failed()] };
    expect(failureCounts(result)).toEqual({ "messaging/a": 2, unknown: 1 });
  });

  it("says nothing when everything was sent or there is no result", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    logFcmFailures("activity", { responses: [{ success: true }] });
    logFcmFailures("activity", undefined);
    expect(log).not.toHaveBeenCalled();
  });

  it("logs a thrown error by its code, never its message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    logPushError("fcm", "activity", Object.assign(new Error("token abc123"), { code: "app/invalid-credential" }));
    expect(log).toHaveBeenCalledWith("[fcm] activity send failed: app/invalid-credential");
  });
});
