import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let user: { id: string; lastSeenAt: Date | null };
const updateMany = vi.fn();
const checkRateLimit = vi.fn(async () => true);

vi.mock("@/lib/auth-guards", () => ({ requireUser: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (...a: unknown[]) => checkRateLimit(...(a as [])) }));
const createDays = vi.fn();
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { updateMany: (...a: unknown[]) => updateMany(...a) },
    userActiveDay: { createMany: (...a: unknown[]) => createDays(...a) },
  },
}));

import { pingPresence } from "@/app/actions/presence";

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pingPresence", () => {
  it("records the day on the first ping of a UTC day only", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-02T00:05:00Z") });
    user = { id: "u1", lastSeenAt: new Date("2027-01-01T23:59:00Z") };
    await pingPresence();
    expect(createDays).toHaveBeenCalledWith({
      data: [{ userId: "u1", day: new Date("2027-01-02") }],
      skipDuplicates: true,
    });

    createDays.mockClear();
    user = { id: "u1", lastSeenAt: new Date("2027-01-02T00:01:00Z") };
    await pingPresence();
    expect(createDays).not.toHaveBeenCalled();
  });

  it("records the day for someone never seen before, and survives a failed write", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    createDays.mockRejectedValueOnce(new Error("db down"));
    user = { id: "u1", lastSeenAt: null };
    expect(await pingPresence()).toEqual({ error: null });
    expect(createDays).toHaveBeenCalledTimes(1);
  });

  it("skips the write while lastSeenAt is under 30s old", async () => {
    user = { id: "u1", lastSeenAt: new Date(Date.now() - 10_000) };
    expect(await pingPresence()).toEqual({ error: null });
    expect(updateMany).not.toHaveBeenCalled();
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it("writes lastSeenAt once it is older, or was never set", async () => {
    user = { id: "u1", lastSeenAt: new Date(Date.now() - 31_000) };
    await pingPresence();
    user = { id: "u1", lastSeenAt: null };
    await pingPresence();
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany.mock.calls[0][0]).toMatchObject({ where: { id: "u1" }, data: { lastSeenAt: expect.any(Date) } });
  });
});
