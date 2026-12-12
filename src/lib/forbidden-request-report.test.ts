import { beforeEach, describe, expect, it, vi } from "vitest";

const captureError = vi.fn(async (..._a: unknown[]) => {});
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

const { reportForbiddenRequest } = await import("@/lib/forbidden-request-report");
const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n] ?? null });

beforeEach(() => {
  captureError.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("reportForbiddenRequest", () => {
  it("logs and captures hostnames and header presence, never cookies", () => {
    reportForbiddenRequest("t-a", headers({ origin: "https://www.yukon3t.com", host: "yukon3t.com", cookie: "secret=1" }), 1_000);
    expect(captureError).toHaveBeenCalledTimes(1);
    const context = captureError.mock.calls[0][1] as Record<string, unknown>;
    expect(context).toMatchObject({ origin: "https://www.yukon3t.com", host: "yukon3t.com", hasGuardHeader: false });
    expect(JSON.stringify(context)).not.toContain("secret");
  });

  it("reports a route at most once per ten minutes", () => {
    reportForbiddenRequest("t-b", headers({}), 1_000);
    reportForbiddenRequest("t-b", headers({}), 2_000);
    expect(captureError).toHaveBeenCalledTimes(1);
    reportForbiddenRequest("t-b", headers({}), 1_000 + 11 * 60_000);
    expect(captureError).toHaveBeenCalledTimes(2);
  });
});
