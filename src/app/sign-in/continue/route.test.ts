import { beforeEach, describe, expect, it, vi } from "vitest";

// /sign-in/continue: where the emailed sign-in link and Sign in with Apple land. The query's return path first (the
// link may open in another browser), then the cookie's; the cookie is taken (cleared) either way; else Home.
const { store } = vi.hoisted(() => ({ store: { path: null as string | null, taken: 0 } }));
vi.mock("@/lib/return-path-server", () => ({
  takeReturnPath: async () => {
    store.taken += 1;
    const path = store.path;
    store.path = null;
    return path;
  },
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { GET } = await import("./route");

async function visit(query: string) {
  return GET(new Request(`https://yukon3t.com/sign-in/continue${query}`)).then(
    () => "NO REDIRECT",
    (err: Error) => err.message,
  );
}

describe("/sign-in/continue", () => {
  beforeEach(() => {
    store.path = null;
    store.taken = 0;
  });

  it("follows a safe ?next= and clears the cookie", async () => {
    store.path = "/post/from-cookie";
    expect(await visit("?next=%2Fmessages%2Fabc")).toBe("REDIRECT /messages/abc");
    expect(store.taken).toBe(1);
    expect(store.path).toBeNull();
  });

  it("falls back to the cookie, then Home", async () => {
    store.path = "/post/from-cookie";
    expect(await visit("")).toBe("REDIRECT /post/from-cookie");
    expect(await visit("")).toBe("REDIRECT /home");
  });

  it("never follows an unsafe ?next=", async () => {
    for (const next of ["https://evil.example", "//evil.example", "%2F%2Fevil.example", "/%2F%2Fevil.example", "/\\evil", "javascript:alert(1)"]) {
      expect(await visit(`?next=${encodeURIComponent(next)}`), next).toBe("REDIRECT /home");
    }
  });
});
