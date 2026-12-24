import { describe, expect, it } from "vitest";
import Link from "next/link";
import { linkifyText } from "./linkify";

// React elements are plain objects ({ type, props, ... }) even without a
// DOM/renderer — inspecting their shape directly keeps this test in the
// "node" environment vitest.config.mts already uses, no jsdom/RTL needed.
type ElementShape = { type: unknown; props: Record<string, unknown> };
function asElement(node: unknown): ElementShape | null {
  if (typeof node !== "object" || node === null || !("type" in node) || !("props" in node)) return null;
  return node as ElementShape;
}

function isLinkTo(node: unknown, href: string): boolean {
  const el = asElement(node);
  return el !== null && el.type === "a" && el.props.href === href;
}

describe("linkifyText", () => {
  it("returns plain text unchanged when there's no link", () => {
    expect(linkifyText("just some text")).toEqual(["just some text"]);
  });

  it("turns a bare URL into a link element", () => {
    const result = linkifyText("https://example.com/reel/123");
    expect(result).toHaveLength(1);
    expect(isLinkTo(result[0], "https://example.com/reel/123")).toBe(true);
  });

  it("splits caption text around an embedded link, keeping both", () => {
    const result = linkifyText("Check this out! https://example.com/x and more");
    expect(result[0]).toBe("Check this out! ");
    expect(isLinkTo(result[1], "https://example.com/x")).toBe(true);
    expect(result[2]).toBe(" and more");
  });

  it("linkifies more than one URL in the same text", () => {
    const result = linkifyText("https://a.com then https://b.com");
    const links = result.filter((n) => isLinkTo(n, "https://a.com") || isLinkTo(n, "https://b.com"));
    expect(links).toHaveLength(2);
  });

  it("opens another site outside the app (new tab / system browser)", () => {
    const el = asElement(linkifyText("https://example.com/x")[0]);
    expect(el?.props.target).toBe("_blank");
    expect(el?.props.rel).toBe("noopener noreferrer");
  });

  it("turns a yukon3t.com link into an in-app link to its path, with no new window", () => {
    for (const [typed, path] of [
      ["https://yukon3t.com/post/abc", "/post/abc"],
      ["https://www.yukon3t.com/u/123?story=9#top", "/u/123?story=9#top"],
      ["http://yukon3t.com/circles/runners", "/circles/runners"],
    ]) {
      const el = asElement(linkifyText(typed)[0]);
      expect(el?.type).toBe(Link);
      expect(el?.props.href).toBe(path);
      expect(el?.props.target).toBeUndefined();
      expect(el?.props.children).toBe(typed);
    }
  });

  it("keeps a preview / lookalike host external", () => {
    for (const typed of ["https://yukon3t.netlify.app/post/1", "https://yukon3t.com.evil.example/post/1"]) {
      expect(isLinkTo(linkifyText(typed)[0], typed)).toBe(true);
    }
  });
});

describe("linkifyText: street addresses", () => {
  const text = (nodes: unknown[]) =>
    nodes
      .map((n) => (typeof n === "string" ? n : String(asElement(n)?.props.children)))
      .join("");

  it("links an address to Google Maps and keeps the typed text", () => {
    const result = linkifyText("Meet at 123 Main St, Springfield, IL 62701 at noon", { addresses: true });
    expect(result[0]).toBe("Meet at ");
    const el = asElement(result[1]);
    expect(el?.type).toBe("a");
    expect(el?.props.href).toBe(
      "https://www.google.com/maps/search/?api=1&query=123%20Main%20St%2C%20Springfield%2C%20IL%2062701",
    );
    expect(el?.props.target).toBe("_blank");
    expect(el?.props.rel).toBe("noopener noreferrer");
    expect(el?.props.className).toBe("underline");
    expect(typeof el?.props.onClick).toBe("function");
    expect(el?.props.children).toBe("123 Main St, Springfield, IL 62701");
    expect(result[2]).toBe(" at noon");
  });

  it("links no address unless asked (captions and comments stay URL-only)", () => {
    expect(linkifyText("Meet at 123 Main St")).toEqual(["Meet at 123 Main St"]);
    expect(linkifyText("Win 2 Tickets To Abbey Road")).toEqual(["Win 2 Tickets To Abbey Road"]);
  });

  it("never double-renders text around a URL after a long-s or Kelvin sign", () => {
    for (const lead of ["ſ", "K"]) {
      const input = `${lead}https://x.co/?q=12 Oak Lane and 9 Pine Rd`;
      expect(text(linkifyText(input, { addresses: true }))).toBe(input);
      expect(text(linkifyText(input))).toBe(input);
    }
  });

  it("leaves plain text without an address untouched", () => {
    expect(linkifyText("a 4 minute drive, 5 miles, 10 Downing", { addresses: true })).toEqual(["a 4 minute drive, 5 miles, 10 Downing"]);
  });

  it("keeps a URL containing an address-like piece as one URL link", () => {
    const url = "https://example.com/place/123-Main-St";
    const result = linkifyText(`${url} and 9 Oak Ave`, { addresses: true });
    expect(isLinkTo(result[0], url)).toBe(true);
    expect(result.filter((n) => asElement(n)?.type === "a")).toHaveLength(2);
    expect(text(result)).toBe(`${url} and 9 Oak Ave`);
  });

  it("links a street-name-first and a lowercase address only with addresses on", () => {
    const german = "Treffen in Hauptstraße 5, 10115 Berlin heute";
    const result = linkifyText(german, { addresses: true });
    expect(result[0]).toBe("Treffen in ");
    expect(asElement(result[1])?.props.href).toBe(
      "https://www.google.com/maps/search/?api=1&query=Hauptstra%C3%9Fe%205%2C%2010115%20Berlin",
    );
    expect(text(result)).toBe(german);
    expect(asElement(linkifyText("meet at 123 main street", { addresses: true })[1])?.type).toBe("a");
    expect(linkifyText(german)).toEqual([german]);
    expect(linkifyText("meet at 123 main street")).toEqual(["meet at 123 main street"]);
  });

  it("round-trips the text exactly with URLs and addresses mixed", () => {
    const input = "a 12 Oak Lane, then https://yukon3t.com/post/1 and 5 Pine Rd, Austin, TX 78701. Done";
    expect(text(linkifyText(input, { addresses: true }))).toBe(input);
  });
});
