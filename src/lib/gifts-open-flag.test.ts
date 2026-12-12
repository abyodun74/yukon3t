import { afterEach, describe, expect, it, vi } from "vitest";
import { giftsOpenMode, parseGiftsOpenMode } from "@/lib/gifts-open-flag";

// The GIFTS_OPEN rollout switch (CLAUDE.md "Gifts open to everyone (GIFTS_OPEN)"): unset, empty, `admin` or anything
// unknown = admins only (today's behaviour); only `all` opens gifts to every member.

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseGiftsOpenMode", () => {
  it("unset, empty and admin are admin, and valid", () => {
    expect(parseGiftsOpenMode(undefined)).toEqual({ mode: "admin", valid: true });
    expect(parseGiftsOpenMode(null)).toEqual({ mode: "admin", valid: true });
    expect(parseGiftsOpenMode("")).toEqual({ mode: "admin", valid: true });
    expect(parseGiftsOpenMode("   ")).toEqual({ mode: "admin", valid: true });
    expect(parseGiftsOpenMode("admin")).toEqual({ mode: "admin", valid: true });
    expect(parseGiftsOpenMode(" ADMIN ")).toEqual({ mode: "admin", valid: true });
  });

  it("only `all` (any case, trimmed) opens gifts", () => {
    expect(parseGiftsOpenMode("all")).toEqual({ mode: "all", valid: true });
    expect(parseGiftsOpenMode(" All ")).toEqual({ mode: "all", valid: true });
  });

  it("anything else is admin and flagged invalid (a typo never opens gifts)", () => {
    for (const raw of ["on", "true", "1", "yes", "everyone", "alll", "al", "open", "off", "secret", "admins", "all,admin"]) {
      expect(parseGiftsOpenMode(raw), raw).toEqual({ mode: "admin", valid: false });
    }
  });
});

describe("giftsOpenMode", () => {
  it("reads GIFTS_OPEN from the given environment", () => {
    expect(giftsOpenMode({})).toBe("admin");
    expect(giftsOpenMode({ GIFTS_OPEN: "admin" })).toBe("admin");
    expect(giftsOpenMode({ GIFTS_OPEN: "all" })).toBe("all");
  });

  it("an unknown value is admin and reported once per instance, never again", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(giftsOpenMode({ GIFTS_OPEN: "everyone" })).toBe("admin");
    expect(giftsOpenMode({ GIFTS_OPEN: "nope" })).toBe("admin");
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain("GIFTS_OPEN");
    // valid values log nothing
    expect(giftsOpenMode({ GIFTS_OPEN: "all" })).toBe("all");
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("is admin in this repo's default environment", () => {
    expect(parseGiftsOpenMode(process.env.GIFTS_OPEN).mode).toBe("admin");
  });
});
