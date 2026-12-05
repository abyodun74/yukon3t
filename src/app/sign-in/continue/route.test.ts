import { beforeEach, describe, expect, it, vi } from "vitest";

// /sign-in/continue: where the emailed sign-in link and Sign in with Apple land. The query's return path first (the
// link may open in another browser), then the cookie's; the cookie is taken (cleared) either way; else Home. With a
// query string the answer is a 200 page that moves on by itself (Netlify appends a request's query to a query-less 3xx
// Location, which echoed an unsafe `next` onto /home); without one, a plain redirect.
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

type Outcome = { kind: "redirect"; location: string } | { kind: "page"; response: Response; body: string };

async function visit(query: string): Promise<Outcome> {
  try {
    const response = await GET(new Request(`https://yukon3t.com/sign-in/continue${query}`));
    return { kind: "page", response, body: await response.text() };
  } catch (err) {
    const message = (err as Error).message;
    if (!message.startsWith("REDIRECT ")) throw err;
    return { kind: "redirect", location: message.slice("REDIRECT ".length) };
  }
}

/** Where the visitor ends up: the redirect's Location, or the page's refresh target. */
function destinationOf(outcome: Outcome): string {
  if (outcome.kind === "redirect") return outcome.location;
  const match = outcome.body.match(/http-equiv="refresh" content="0; url='([^']*)'"/);
  if (!match) throw new Error(`no refresh in ${outcome.body}`);
  return match[1].replace(/&amp;/g, "&");
}

describe("/sign-in/continue", () => {
  beforeEach(() => {
    store.path = null;
    store.taken = 0;
  });

  it("follows a safe ?next= and clears the cookie", async () => {
    store.path = "/post/from-cookie";
    expect(destinationOf(await visit("?next=%2Fmessages%2Fabc"))).toBe("/messages/abc");
    expect(store.taken).toBe(1);
    expect(store.path).toBeNull();
  });

  it("falls back to the cookie, then Home, with a plain redirect when the address has no query", async () => {
    store.path = "/post/from-cookie";
    expect(await visit("")).toEqual({ kind: "redirect", location: "/post/from-cookie" });
    expect(await visit("")).toEqual({ kind: "redirect", location: "/home" });
  });

  it("answers a request with a query with a no-store, no-referrer page (no Location for the CDN to append to)", async () => {
    const outcome = await visit("?next=%2Fpost%2Fabc");
    expect(outcome.kind).toBe("page");
    if (outcome.kind !== "page") return;
    expect(outcome.response.status).toBe(200);
    expect(outcome.response.headers.get("location")).toBeNull();
    expect(outcome.response.headers.get("cache-control")).toBe("no-store");
    expect(outcome.response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(outcome.response.headers.get("content-type")).toMatch(/^text\/html/);
    expect(destinationOf(outcome)).toBe("/post/abc");
    expect(outcome.body).toContain('<a href="/post/abc">');
  });

  it("never follows an unsafe ?next=, and never passes it along", async () => {
    for (const next of ["https://evil.example", "//evil.example", "%2F%2Fevil.example", "/%2F%2Fevil.example", "/\\evil", "javascript:alert(1)"]) {
      const outcome = await visit(`?next=${encodeURIComponent(next)}`);
      expect(destinationOf(outcome), next).toBe("/home");
      if (outcome.kind === "page") {
        expect(outcome.response.headers.get("location"), next).toBeNull();
        expect(outcome.body, next).not.toContain("next=");
        expect(outcome.body, next).not.toContain("evil");
      }
    }
  });

  it("fuzz: an unsafe ?next= never appears in the answer, encoded or not", async () => {
    const pieces = ["/", "//", "\\", "evil.example", "%2f", "%5C", "%2e%2e", "..", "javascript:", "@", ":", "<", ">", '"', "'", " ", "\u0000", "?", "#", "&next=", "https:"];
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let i = 0; i < 300; i++) {
      let next = "";
      const length = 1 + rand(6);
      for (let j = 0; j < length; j++) next += pieces[rand(pieces.length)];
      // Make every candidate unsafe for sure: a leading `//` is never a return path.
      next = `//${next}evil`;
      const outcome = await visit(`?next=${encodeURIComponent(next)}`);
      expect(destinationOf(outcome), next).toBe("/home");
      if (outcome.kind === "page") {
        expect(outcome.response.headers.get("location")).toBeNull();
        expect(outcome.body).not.toContain("evil");
        expect(outcome.body).not.toContain(encodeURIComponent(next));
      }
    }
  });

  it("drops a query Netlify carried over from the sign-in callback (used token, email address)", async () => {
    store.path = "/post/from-cookie";
    const outcome = await visit("?callbackUrl=https%3A%2F%2Fyukon3t.com%2Fsign-in%2Fcontinue&token=abc123&email=a%40b.example");
    expect(destinationOf(outcome)).toBe("/post/from-cookie");
    if (outcome.kind !== "page") throw new Error("expected the page");
    expect(outcome.body).not.toMatch(/abc123|b\.example|token|email/);
  });

  it("escapes a safe path's query characters inside the page", async () => {
    const outcome = await visit(`?next=${encodeURIComponent("/post/abc?x=1&y='2'")}`);
    expect(outcome.kind).toBe("page");
    if (outcome.kind !== "page") return;
    expect(outcome.body).not.toMatch(/url='[^']*'[^"]*'/);
    expect(outcome.body).not.toContain("<script");
  });
});
