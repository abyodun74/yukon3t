import { describe, expect, it } from "vitest";
import { clampPostText } from "@/lib/post-text-preview";

describe("clampPostText", () => {
  it("leaves short text alone, including exactly at the threshold", () => {
    expect(clampPostText("hello world", 400)).toEqual({ text: "hello world", truncated: false, plain: false });
    const exact = "a".repeat(400);
    expect(clampPostText(exact, 400).truncated).toBe(false);
    expect(clampPostText(`${exact}b`, 400).truncated).toBe(true);
  });

  it("cuts on a word boundary, never mid-word", () => {
    const text = "alpha beta gamma delta epsilon";
    const out = clampPostText(text, 13); // would end in "alpha beta ga"
    expect(out.truncated).toBe(true);
    expect(out.text).toBe("alpha beta");
    expect(clampPostText(text, 10).text).toBe("alpha beta"); // the space is right at the limit
  });

  it("keeps line breaks and also cuts at a newline", () => {
    expect(clampPostText("one\ntwo\nthree\nfour", 12).text).toBe("one\ntwo");
  });

  it("caps the number of lines", () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line number ${i} of the poem`).join("\n");
    const out = clampPostText(lines, 400, 12);
    expect(out.truncated).toBe(true);
    expect(out.text.split("\n")).toHaveLength(12);
    expect(clampPostText("a\nb\nc", 400, 12).truncated).toBe(false);
  });

  it("never splits a URL, a hashtag or a mention", () => {
    const url = "https://example.com/a/very/long/path?x=1";
    const text = `see ${url} and more words after it`;
    for (let max = 5; max < text.length; max++) {
      const out = clampPostText(text, max);
      expect(out.truncated).toBe(true);
      for (const token of out.text.split(/\s+/)) {
        if (token.startsWith("http")) expect(token).toBe(url);
      }
    }
    const tags = "intro #hashtag_one @someone_else outro words here";
    const allowed = tags.split(/\s+/);
    for (let max = 14; max < tags.length - 3; max++) {
      for (const token of clampPostText(tags, max).text.split(/\s+/)) expect(allowed).toContain(token);
    }
  });

  it("never splits an emoji sequence (surrogate pair, ZWJ family, flag)", () => {
    const zwj = String.fromCharCode(0x200d);
    const family = `\u{1F468}${zwj}\u{1F469}${zwj}\u{1F467}${zwj}\u{1F466}`;
    const flag = "\u{1F1E8}\u{1F1E6}";
    const text = `${family.repeat(30)}${flag.repeat(10)}`; // no whitespace at all
    for (let max = 12; max < 120; max++) {
      const out = clampPostText(text, max);
      expect(out.text.length).toBeGreaterThan(0);
      expect(out.text.length).toBeLessThanOrEqual(max);
      const last = out.text.charCodeAt(out.text.length - 1);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false); // not the first half of a pair
      expect(out.text.endsWith(zwj)).toBe(false);
      // Whole families only: the cut is on a family boundary while the text is families.
      if (out.text.length <= family.length * 30) expect(out.text.length % family.length).toBe(0);
    }
  });

  it("cuts unspaced scripts (CJK) at a character boundary and RTL text on a word", () => {
    expect(clampPostText("漢".repeat(1000), 400).text).toHaveLength(400);
    const arabic = Array.from({ length: 500 }, () => "كلمة").join(" ");
    const out = clampPostText(arabic, 400);
    expect(out.truncated).toBe(true);
    expect(out.text.split(" ").every((w) => w === "كلمة")).toBe(true);
  });

  it("moves before a URL the limit would cut, keeps a leading URL whole, and refuses to link a giant one", () => {
    expect(clampPostText(`hi there https://example.com/${"a".repeat(500)}`, 40).text).toBe("hi there");
    const lead = `https://example.com/${"a".repeat(500)} tail words`;
    const whole = clampPostText(lead, 100);
    expect(whole.text).toBe(lead.split(" ")[0]);
    expect(whole.plain).toBe(false);
    const giant = clampPostText(`https://example.com/${"a".repeat(5000)}`, 100);
    expect(giant.truncated).toBe(true);
    expect(giant.plain).toBe(true);
    expect(giant.text).toHaveLength(100);
  });

  it("handles the longest allowed text quickly and returns a small preview", () => {
    const words = Array.from({ length: 6000 }, (_, i) => `w${i}`).join(" ");
    const started = Date.now();
    const out = clampPostText(words, 600, 20);
    expect(Date.now() - started).toBeLessThan(100);
    expect(out.text.length).toBeLessThanOrEqual(600);
    expect(out.truncated).toBe(true);
  });

  it("returns the text unchanged for a non-positive limit", () => {
    expect(clampPostText("abc", 0).truncated).toBe(false);
  });
});

describe("clampPostText regressions: what never collapsed before still does not", () => {
  // The rule git HEAD's TruncatedText had: collapsed only when longer than 400 characters.
  const oldCollapsed = (text: string) => text.length > 400;
  const samples = [
    "short",
    "para one\n\npara two\n\npara three\n\n\n\npara four",
    Array.from({ length: 40 }, (_, i) => `line number ${i} of the poem`).join("\n"), // 40 lines, ~150 chars
    "a\n".repeat(150), // 150 lines, 300 chars
    `${"x".repeat(399)}\n\n\n\n\n\n\n\n\n\n\n\n\n\ny`.slice(0, 400),
    "x".repeat(400),
    "x ".repeat(200),
    "x\n".repeat(201), // 402 chars
    "word ".repeat(100),
  ];
  it("matches the old 400-character rule for the plain-post call", () => {
    for (const text of samples) {
      expect(clampPostText(text, 400, 12).truncated, JSON.stringify(text.slice(0, 20))).toBe(oldCollapsed(text));
    }
  });

  it("still collapses many-line text once it is over the character limit", () => {
    const out = clampPostText("a\n".repeat(300), 400, 12);
    expect(out.truncated).toBe(true);
    expect(out.text.split("\n")).toHaveLength(12);
  });

  it("cuts a huge unbroken run after a tiny head instead of previewing only the head", () => {
    const out = clampPostText(`Hi ${"漢".repeat(30000)}`, 400);
    expect(out.truncated).toBe(true);
    expect(out.text.length).toBe(400);
    expect(out.text.startsWith("Hi 漢")).toBe(true);
  });

  it("keeps the whitespace cut when the run after a short head is a URL or short", () => {
    expect(clampPostText(`Hi https://example.com/${"a".repeat(1000)}`, 400).text).toBe(`Hi`);
    expect(clampPostText("intro #hashtag_one @someone_else outro", 14).text).toBe("intro");
  });
});
