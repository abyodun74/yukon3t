import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNED_IN_LANDING,
  returnPathFromRequestPath,
  safeReturnPath,
  signedInDestination,
  signInContinueDocument,
  withReturnPath,
} from "@/lib/return-path";

describe("safeReturnPath", () => {
  it("keeps ordinary in-app pages with their query", () => {
    for (const path of [
      "/messages/clx123",
      "/circles/my-circle?tab=events",
      "/post/abc",
      "/u/clu9",
      "/collab/b1",
      "/muse",
      "/muse/m1?comment=c2",
      "/discover?sort=recent",
    ]) {
      expect(safeReturnPath(path)).toBe(path);
    }
  });

  it("refuses every open-redirect shape", () => {
    const attempts: unknown[] = [
      "https://evil.example/x",
      "http://evil.example",
      "//evil.example/x",
      "///evil.example",
      "/\\evil.example",
      "\\/evil.example",
      "\\\\evil.example",
      "/%2F%2Fevil.example",
      "/%2f%2fevil.example",
      "/%5Cevil.example",
      "/%5cevil.example",
      "/%252F%252Fevil.example",
      "/%2e%2e/%2e%2e/evil",
      "/a/../../evil",
      "/%00",
      "/%0d%0aLocation:%20https://evil.example",
      "/x\r\nLocation: https://evil.example",
      "/x\tx",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,hi",
      "vbscript:x",
      "evil.example",
      "mailto:a@b.c",
      " /messages/a",
      "/messages//x",
      "/messages/<script>",
      "/messages/a\"onload=",
      "",
      null,
      undefined,
      42,
      {},
      ["/messages/a"],
      `/${"a".repeat(600)}`,
    ];
    for (const attempt of attempts) {
      expect(safeReturnPath(attempt), String(attempt)).toBeNull();
    }
  });

  it("refuses the sign-in / sign-up / verify / onboarding flow, the default landing and non-pages", () => {
    for (const path of [
      "/",
      "/home",
      "/home?scope=all",
      "/onboarding",
      "/onboarding?next=/muse",
      "/sign-in",
      "/sign-in/continue?next=/x",
      "/sign-in/verify-device",
      "/sign-up",
      "/sign-up/verify-phone",
      "/verify-email?verified=1",
      "/forgot-password",
      "/reset-password",
      "/try",
      "/api/auth/callback/resend",
      "/api/avatar/x",
      "/_next/static/x.js",
    ]) {
      expect(safeReturnPath(path), path).toBeNull();
    }
  });

  it("doesn't mistake a longer name for a flow prefix", () => {
    expect(safeReturnPath("/homework")).toBe("/homework");
    expect(safeReturnPath("/sign-inx")).toBe("/sign-inx");
    expect(safeReturnPath("/apiary")).toBe("/apiary");
  });

  it("fuzz: anything it accepts is a single-slash relative path on this origin", () => {
    const pieces = ["/", "//", "\\", "%2f", "%5c", "..", ".", "evil.example", ":", "@", "?", "#", "a", "http:", "%25", "\n", " "];
    let seed = 7;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 3000; i++) {
      let raw = "";
      const n = 1 + Math.floor(rand() * 6);
      for (let j = 0; j < n; j++) raw += pieces[Math.floor(rand() * pieces.length)];
      const safe = safeReturnPath(raw);
      if (safe === null) continue;
      expect(safe.startsWith("/"), raw).toBe(true);
      expect(safe.startsWith("//"), raw).toBe(false);
      expect(safe.includes("\\"), raw).toBe(false);
      expect(new URL(safe, "https://yukon3t.com").origin, raw).toBe("https://yukon3t.com");
    }
  });
});

describe("withReturnPath", () => {
  it("adds a safe next, encoded, after ? or &", () => {
    expect(withReturnPath("/sign-in", "/messages/a?b=1")).toBe("/sign-in?next=%2Fmessages%2Fa%3Fb%3D1");
    expect(withReturnPath("/sign-in?error=invalid", "/post/p")).toBe("/sign-in?error=invalid&next=%2Fpost%2Fp");
  });

  it("leaves the address alone for no or an unsafe next", () => {
    expect(withReturnPath("/sign-in", null)).toBe("/sign-in");
    expect(withReturnPath("/sign-in", "//evil.example")).toBe("/sign-in");
    expect(withReturnPath("/onboarding", "/home")).toBe("/onboarding");
  });
});

describe("returnPathFromRequestPath", () => {
  it("is the requested page, without the router's _rsc parameter", () => {
    expect(returnPathFromRequestPath("/circles/x?tab=events&_rsc=abc")).toBe("/circles/x?tab=events");
    expect(returnPathFromRequestPath("/post/p?_rsc=1")).toBe("/post/p");
  });

  it("is null for Home, the flow, unsafe or missing headers", () => {
    expect(returnPathFromRequestPath("/home")).toBeNull();
    expect(returnPathFromRequestPath("/onboarding")).toBeNull();
    expect(returnPathFromRequestPath("//evil.example")).toBeNull();
    expect(returnPathFromRequestPath(null)).toBeNull();
    expect(returnPathFromRequestPath("")).toBeNull();
  });
});

describe("signedInDestination", () => {
  it("takes the first safe candidate, else Home", () => {
    expect(signedInDestination("/post/a", "/post/b")).toBe("/post/a");
    expect(signedInDestination("https://evil.example", "/post/b")).toBe("/post/b");
    expect(signedInDestination(null, null)).toBe(DEFAULT_SIGNED_IN_LANDING);
    expect(signedInDestination("//evil.example", "/sign-in")).toBe("/home");
  });
});

describe("signedInDestination drops unsafe values entirely (fuzz)", () => {
  it("answers exactly Home, with no query, for any unsafe candidate", () => {
    const pieces = ["/", "//", "\\", "evil.example", "%2f", "%5c", "%2e", "..", "javascript:", "@", ":", " ", "?", "#", "&", "next="];
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      let raw = "//";
      for (let j = 0, n = 1 + rand(6); j < n; j++) raw += pieces[rand(pieces.length)];
      expect(signedInDestination(raw, null), raw).toBe("/home");
    }
  });
});

describe("signInContinueDocument", () => {
  it("refreshes to the destination and links to it, escaped", () => {
    const html = signInContinueDocument("/post/abc?x=1&y=2");
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url='/post/abc?x=1&amp;y=2'">`);
    expect(html).toContain(`<a href="/post/abc?x=1&amp;y=2">`);
    expect(html).not.toContain("<script");
  });

  it("refreshes after 0s, which browsers treat as a history-replacing redirect (no Back entry)", () => {
    expect(signInContinueDocument("/home")).toMatch(/http-equiv="refresh" content="0; url=/);
  });

  it("can't be broken out of by quotes or angle brackets", () => {
    const html = signInContinueDocument(`/p?a='"><script>x</script>`);
    expect(html).not.toContain("<script>");
    expect(html).not.toMatch(/url='[^']*'[^"]/);
  });
});
