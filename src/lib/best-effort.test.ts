import { describe, expect, it, vi } from "vitest";

const captureError = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

const { bestEffort } = await import("@/lib/best-effort");

describe("bestEffort", () => {
  it("returns true when the step runs", async () => {
    expect(await bestEffort("x", async () => {})).toBe(true);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("swallows a throw (sync or async), reports it and returns false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      await bestEffort("x", () => {
        throw new Error("sync");
      }),
    ).toBe(false);
    expect(
      await bestEffort(
        "x",
        async () => {
          throw new Error("async");
        },
        { userId: "u" },
      ),
    ).toBe(false);
    expect(captureError).toHaveBeenCalledTimes(2);
  });
});
