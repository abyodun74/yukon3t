import { describe, expect, it } from "vitest";
import { isConnectionUploadCode, presignFailureCode, uploadFailureCode } from "@/lib/upload-errors";

describe("uploadFailureCode", () => {
  it("a timed-out try is upload_timeout", () => {
    expect(uploadFailureCode({ kind: "timeout" }, true)).toBe("upload_timeout");
  });
  it("a rejected fetch is network online and offline offline", () => {
    expect(uploadFailureCode({ kind: "reject" }, true)).toBe("network");
    expect(uploadFailureCode({ kind: "reject" }, false)).toBe("offline");
  });
  it("storage 408/425/429/5xx is storage_unavailable, other 4xx is storage_rejected", () => {
    for (const status of [408, 425, 429, 500, 502, 503]) {
      expect(uploadFailureCode({ kind: "status", status }, true)).toBe("storage_unavailable");
    }
    for (const status of [400, 403, 412]) {
      expect(uploadFailureCode({ kind: "status", status }, true)).toBe("storage_rejected");
    }
  });
});

describe("presignFailureCode", () => {
  it("maps the route's answers to distinct codes", () => {
    expect(presignFailureCode({ kind: "status", status: 404 }, true)).toBe("stale_deployment");
    expect(presignFailureCode({ kind: "status", status: 401 }, true)).toBe("unauthorized");
    expect(presignFailureCode({ kind: "status", status: 403 }, true)).toBe("forbidden");
    expect(presignFailureCode({ kind: "status", status: 429 }, true)).toBe("rate_limited");
    expect(presignFailureCode({ kind: "status", status: 500 }, true)).toBe("presign_failed");
    expect(presignFailureCode({ kind: "status", status: 413 }, true)).toBe("presign_failed");
    expect(presignFailureCode({ kind: "timeout" }, true)).toBe("upload_timeout");
    expect(presignFailureCode({ kind: "reject" }, false)).toBe("offline");
    expect(presignFailureCode({ kind: "reject" }, true)).toBe("network");
  });
});

describe("isConnectionUploadCode", () => {
  it("separates connection problems from ones the person must act on", () => {
    expect(isConnectionUploadCode("offline")).toBe(true);
    expect(isConnectionUploadCode("storage_unavailable")).toBe(true);
    expect(isConnectionUploadCode("storage_rejected")).toBe(false);
    expect(isConnectionUploadCode("file_unreadable")).toBe(false);
  });
});
