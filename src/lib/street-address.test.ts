import { describe, expect, it } from "vitest";
import { URL_FLAGS, URL_SOURCE, findStreetAddresses, mapsUrlForAddress } from "./street-address";

function found(text: string): string[] {
  return findStreetAddresses(text).map((m) => text.slice(m.start, m.end));
}

describe("findStreetAddresses: matches", () => {
  const cases: Array<[string, string]> = [
    ["123 Main Street", "123 Main Street"],
    ["Meet me at 123 Main St.", "123 Main St"],
    ["it is 1600 Pennsylvania Ave NW, Washington, DC 20500 ok", "1600 Pennsylvania Ave NW, Washington, DC 20500"],
    ["350 5th Ave, New York, NY 10118", "350 5th Ave, New York, NY 10118"],
    ["221 N Michigan Blvd", "221 N Michigan Blvd"],
    ["45 West Oak Road Apt 4B", "45 West Oak Road Apt 4B"],
    ["45 Oak Rd #12, Springfield, IL 62701", "45 Oak Rd #12, Springfield, IL 62701"],
    ["10 Downing Street, London SW1A 2AA", "10 Downing Street, London SW1A 2AA"],
    ["100 Queen St W, Toronto, ON M5H 2N2", "100 Queen St W, Toronto, ON M5H 2N2"],
    ["12 Elm Close", "12 Elm Close"],
    ["9 Rue Court", "9 Rue Court"],
    ["77 Sunset Pkwy, Suite 200, Austin, TX 78701, USA", "77 Sunset Pkwy, Suite 200, Austin, TX 78701, USA"],
    ["see 5 Oak Trail", "5 Oak Trail"],
    ["address: 8 Harbour Crescent, Leeds LS1 4AP.", "8 Harbour Crescent, Leeds LS1 4AP"],
  ];
  it.each(cases)("%s", (text, expected) => {
    expect(found(text)).toEqual([expected]);
  });

  it("finds two addresses in one message", () => {
    expect(found("From 12 Oak Lane to 99 Pine Ave, Boston, MA 02108 please")).toEqual([
      "12 Oak Lane",
      "99 Pine Ave, Boston, MA 02108",
    ]);
  });

  it("does not take a city without a ZIP/postal code, with or without a valid state", () => {
    expect(found("Go to 123 Main St, Then turn left")).toEqual(["123 Main St"]);
    expect(found("Meet at 12 Oak Ln, Thanks, OK")).toEqual(["12 Oak Ln"]);
    expect(found("45 Oak Rd, Springfield, IL")).toEqual(["45 Oak Rd"]);
    expect(found("Meet at 12 Oak Ln, Thanks, OK 73008")).toEqual(["12 Oak Ln, Thanks, OK 73008"]);
  });

  it("only accepts real US/Canadian region codes", () => {
    expect(found("12 Oak Ln, Springfield, ZZ 62701")).toEqual(["12 Oak Ln"]);
  });
});

describe("findStreetAddresses: never matches", () => {
  const cases = [
    "I walked 5 miles",
    "10 Downing",
    "see you at 10:30 Main St",
    "it costs $5 Oak Way",
    "call 555-1234 Main St",
    "a 4 minute drive",
    "a 4 Minute Drive",
    "3 star place",
    "Chapter 3 The Way",
    "123 main st",
    "5 Way",
    "12-34 Queens Hwy",
    "Main Street",
    "2 Dr",
    "Top 5 Reasons To Visit Our Place",
    "Win 2 Tickets To Abbey Road",
    "I have 3 Kids St",
    "Only 99 Cents Drive",
    "10 Things To Do Way",
    "I paid 5 Big Fancy Corner Cafe Road",
    "in 20 minutes",
    "at 5 pm",
    "+1 555 123 4567",
    "version 2 Release Notes",
    "",
  ];
  it.each(cases)("%j", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("keeps an address-like piece of a URL inside the URL", () => {
    expect(found("https://example.com/maps/123 Main St")).toEqual([]);
    expect(found("https://example.com/a?q=123+Main+Street&x=1")).toEqual([]);
    const text = "go https://example.com/x then 123 Main St";
    expect(found(text)).toEqual(["123 Main St"]);
  });

  it("a URL after a stray long-s or Kelvin sign is still one URL, never an address too", () => {
    for (const lead of ["ſ", "K"]) {
      const text = `${lead}https://x.co/?q=12 Oak Lane`;
      const urls = [...text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
      for (const m of findStreetAddresses(text)) {
        for (const [us, ue] of urls) expect(m.start < ue && m.end > us).toBe(false);
      }
    }
  });

  it("does not cross a line break", () => {
    expect(found("123\nMain St")).toEqual([]);
    expect(found("123 Main\nSt")).toEqual([]);
  });
});

describe("mapsUrlForAddress", () => {
  it("builds the Google Maps search link with the address encoded", () => {
    expect(mapsUrlForAddress("123 Main St, Springfield, IL 62701")).toBe(
      "https://www.google.com/maps/search/?api=1&query=123%20Main%20St%2C%20Springfield%2C%20IL%2062701",
    );
  });
});

describe("findStreetAddresses: fuzz", () => {
  const pieces = [
    "123", "Main", "St", "Street", "Ave", "N", "NW", ",", ".", " ", "  ", "\n", "#4", "Apt", "4B", "Springfield", "IL",
    "62701", "https://example.com/a", "https://x.co/12 Main St", "http", "://", "$", ":", "-", "Dr", "é", "😀", "ſ", "K", "Kids", "OK", "Way",
    "SW1A", "2AA", "M5H", "2N2", "Canada", "USA", "5", "miles", "the", "5th",
  ];
  function rng(seed: number) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }

  it("never throws, stays in order, never overlaps itself or a URL, and slices back to the text", () => {
    const next = rng(42);
    for (let i = 0; i < 3000; i++) {
      const n = 1 + Math.floor(next() * 14);
      let text = "";
      for (let j = 0; j < n; j++) text += pieces[Math.floor(next() * pieces.length)] + (next() < 0.7 ? " " : "");
      const matches = findStreetAddresses(text);
      let prevEnd = 0;
      for (const m of matches) {
        expect(m.start).toBeGreaterThanOrEqual(prevEnd);
        expect(m.end).toBeGreaterThan(m.start);
        expect(text.slice(m.start, m.end)).toBe(text.slice(m.start, m.end).trim());
        prevEnd = m.end;
      }
      for (const url of text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))) {
        const us = url.index ?? 0;
        const ue = us + url[0].length;
        for (const m of matches) expect(m.start < ue && m.end > us).toBe(false);
      }
    }
  });

  it("stays fast on long hostile input", () => {
    const t0 = Date.now();
    findStreetAddresses("123 " + "Aaaa ".repeat(5000) + "x");
    findStreetAddresses("1 ".repeat(20000));
    findStreetAddresses("1 Main St, " + "Abc ".repeat(5000));
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
