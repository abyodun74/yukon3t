import { describe, expect, it } from "vitest";
import { shouldStopBatch, summarizeBatch } from "@/lib/posting-batch";

describe("shouldStopBatch", () => {
  it("stops on wall-type failures", () => {
    for (const c of ["network", "offline", "timeout", "server_error", "rate_limited", "stale_deployment", "unauthorized"]) {
      expect(shouldStopBatch(c)).toBe(true);
    }
  });
  it("goes on after an item-specific failure", () => {
    for (const c of ["too_large", "invalid", "moderation", "other"]) {
      expect(shouldStopBatch(c)).toBe(false);
    }
  });
});

describe("summarizeBatch", () => {
  it("reports posted, failed (with why) and not tried, in order", () => {
    const summary = summarizeBatch(
      ["a", "b", "c", "d"],
      [
        { id: "a", ok: true },
        { id: "b", ok: false, code: "network" },
      ],
    );
    expect(summary.posted).toEqual(["a"]);
    expect(summary.failed).toEqual([{ id: "b", code: "network" }]);
    expect(summary.notTried).toEqual(["c", "d"]);
  });

  it("a clean run leaves nothing failed or untried", () => {
    const s = summarizeBatch(["a", "b"], [
      { id: "a", ok: true },
      { id: "b", ok: true },
    ]);
    expect(s).toEqual({ posted: ["a", "b"], failed: [], notTried: [] });
  });

  it("an item failing for its own reason does not hide the later ones that posted", () => {
    const s = summarizeBatch(["a", "b", "c"], [
      { id: "a", ok: true },
      { id: "b", ok: false, code: "too_large" },
      { id: "c", ok: true },
    ]);
    expect(s.posted).toEqual(["a", "c"]);
    expect(s.failed).toEqual([{ id: "b", code: "too_large" }]);
    expect(s.notTried).toEqual([]);
  });
});
