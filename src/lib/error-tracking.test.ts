import { beforeEach, describe, expect, it, vi } from "vitest";

// captureError (src/lib/error-tracking.ts): the optional explicit Sentry fingerprint used by the coin store's alert-only
// checks, and that calls without it are unchanged. @sentry/nextjs is mocked; nothing is sent.

const captureException = vi.fn();
vi.mock("@sentry/nextjs", () => ({ captureException: (...a: unknown[]) => captureException(...a) }));

const { captureError } = await import("./error-tracking");

beforeEach(() => {
  vi.unstubAllEnvs();
  captureException.mockClear();
});

describe("captureError", () => {
  it("does nothing without a DSN", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    await captureError(new Error("x"), { a: 1 }, { fingerprint: ["k"] });
    expect(captureException).not.toHaveBeenCalled();
  });

  it("without a fingerprint passes exactly what it always did", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@example.invalid/1");
    const err = new Error("x");
    await captureError(err, { a: 1 });
    expect(captureException).toHaveBeenLastCalledWith(err, { extra: { a: 1 } });
    await captureError(err);
    expect(captureException).toHaveBeenLastCalledWith(err, undefined);
    await captureError(err, { a: 1 }, { fingerprint: [] });
    expect(captureException).toHaveBeenLastCalledWith(err, { extra: { a: 1 } });
  });

  it("with a fingerprint groups by it", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@example.invalid/1");
    const err = new Error("x");
    await captureError(err, { a: 1 }, { fingerprint: ["coin-paid-uncredited", "cp1"] });
    expect(captureException).toHaveBeenLastCalledWith(err, { extra: { a: 1 }, fingerprint: ["coin-paid-uncredited", "cp1"] });
    await captureError(err, undefined, { fingerprint: ["k"] });
    expect(captureException).toHaveBeenLastCalledWith(err, { fingerprint: ["k"] });
  });
});
