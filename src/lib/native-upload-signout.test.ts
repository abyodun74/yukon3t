import { describe, expect, it } from "vitest";
import {
  EXPLICIT_SIGNOUT_KEY,
  clearExplicitSignOut,
  markExplicitSignOut,
  userToCancelOnStart,
  userToCancelWhenNoMember,
} from "@/lib/native-upload-signout";

function memory() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

describe("when native background jobs are cancelled", () => {
  it("a lost cookie (no member, no explicit sign-out) cancels nothing", () => {
    expect(userToCancelWhenNoMember(memory())).toBeNull();
  });

  it("an explicit sign-out cancels that member's jobs once, then the marker is gone", () => {
    const store = memory();
    markExplicitSignOut("u1", store);
    expect(store.getItem(EXPLICIT_SIGNOUT_KEY)).toBe("u1");
    expect(userToCancelWhenNoMember(store)).toBe("u1");
    clearExplicitSignOut(store);
    expect(userToCancelWhenNoMember(store)).toBeNull();
  });

  it("signing in as a different member than the last one cancels the last one's jobs; the same member cancels nothing", () => {
    const store = memory();
    expect(userToCancelOnStart("u2", "u1", store)).toBe("u1");
    expect(userToCancelOnStart("u1", "u1", store)).toBeNull();
    expect(userToCancelOnStart("u1", null, store)).toBeNull();
  });

  it("an explicit sign-out marker wins at the next start, even for the same member", () => {
    const store = memory();
    markExplicitSignOut("u1", store);
    expect(userToCancelOnStart("u1", "u1", store)).toBe("u1");
  });

  it("marks nothing without a user id and survives a blocked store", () => {
    const store = memory();
    markExplicitSignOut(null, store);
    expect(store.getItem(EXPLICIT_SIGNOUT_KEY)).toBeNull();
    const blocked = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(() => markExplicitSignOut("u1", blocked)).not.toThrow();
    expect(userToCancelWhenNoMember(blocked)).toBeNull();
  });
});
