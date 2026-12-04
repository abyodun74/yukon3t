import { encode } from "next-auth/jwt";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The return-path cookie (src/lib/return-path-server.ts) against an in-memory cookie jar: what is stored, how it is
// read back and cleared, and that anything expired, tampered with or unsafe is ignored.

const { jar, setCalls, requestHeaders } = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  setCalls: [] as { name: string; options: Record<string, unknown> }[],
  requestHeaders: new Map<string, string>(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      jar.set(name, value);
      setCalls.push({ name, options });
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
  headers: async () => ({ get: (name: string) => requestHeaders.get(name) ?? null }),
}));

process.env.AUTH_SECRET = "test-secret-for-return-path-cookie-0123456789";

const { rememberReturnPath, readReturnPath, takeReturnPath, currentRequestReturnPath } = await import(
  "@/lib/return-path-server"
);
const { RETURN_PATH_COOKIE, RETURN_PATH_MAX_AGE_SECONDS, REQUEST_PATH_HEADER } = await import("@/lib/return-path");

describe("return-path cookie", () => {
  beforeEach(() => {
    jar.clear();
    setCalls.length = 0;
    requestHeaders.clear();
  });

  it("stores a safe path as a short-lived HttpOnly, SameSite=Lax cookie, never the path in clear", async () => {
    await rememberReturnPath("/messages/abc");
    expect(setCalls).toHaveLength(1);
    expect(setCalls[0].name).toBe(RETURN_PATH_COOKIE);
    expect(setCalls[0].options).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: RETURN_PATH_MAX_AGE_SECONDS,
    });
    expect(jar.get(RETURN_PATH_COOKIE)).not.toContain("/messages/abc");
    expect(await readReturnPath()).toBe("/messages/abc");
  });

  it("stores nothing for an unsafe or missing path, and keeps what was there", async () => {
    for (const raw of ["//evil.example", "https://evil.example", "/home", "/sign-in", null, undefined, 5]) {
      await rememberReturnPath(raw);
    }
    expect(setCalls).toHaveLength(0);
    await rememberReturnPath("/post/p1");
    await rememberReturnPath("//evil.example");
    expect(await readReturnPath()).toBe("/post/p1");
  });

  it("take reads once and clears the cookie", async () => {
    await rememberReturnPath("/circles/c?tab=events");
    expect(await takeReturnPath()).toBe("/circles/c?tab=events");
    expect(jar.has(RETURN_PATH_COOKIE)).toBe(false);
    expect(await takeReturnPath()).toBeNull();
  });

  it("ignores (and clears) a tampered or foreign cookie", async () => {
    jar.set(RETURN_PATH_COOKIE, "not-a-token");
    expect(await takeReturnPath()).toBeNull();
    expect(jar.has(RETURN_PATH_COOKIE)).toBe(false);
    // Encrypted under another salt (e.g. another cookie's value pasted in): unreadable here.
    jar.set(
      RETURN_PATH_COOKIE,
      await encode({ token: { path: "/post/p" }, secret: process.env.AUTH_SECRET!, salt: "yukon3t.pending-verification" }),
    );
    expect(await readReturnPath()).toBeNull();
  });

  it("ignores an expired cookie", async () => {
    jar.set(
      RETURN_PATH_COOKIE,
      await encode({ token: { path: "/post/p" }, secret: process.env.AUTH_SECRET!, salt: RETURN_PATH_COOKIE, maxAge: -60 }),
    );
    expect(await takeReturnPath()).toBeNull();
    expect(jar.has(RETURN_PATH_COOKIE)).toBe(false);
  });

  it("re-validates on read: a validly signed but unsafe path is still refused", async () => {
    jar.set(
      RETURN_PATH_COOKIE,
      await encode({ token: { path: "//evil.example" }, secret: process.env.AUTH_SECRET!, salt: RETURN_PATH_COOKIE }),
    );
    expect(await readReturnPath()).toBeNull();
  });
});

describe("currentRequestReturnPath", () => {
  beforeEach(() => requestHeaders.clear());

  it("is the page the proxy recorded, when it is a destination", async () => {
    requestHeaders.set(REQUEST_PATH_HEADER, "/post/p1?_rsc=x");
    expect(await currentRequestReturnPath()).toBe("/post/p1");
    requestHeaders.set(REQUEST_PATH_HEADER, "/home");
    expect(await currentRequestReturnPath()).toBeNull();
    requestHeaders.clear();
    expect(await currentRequestReturnPath()).toBeNull();
  });
});
