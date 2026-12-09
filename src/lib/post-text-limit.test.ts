import { describe, expect, it } from "vitest";
import {
  STYLED_LONG_TEXT_WEIGHT,
  STYLED_POST_MAX_CHARS,
  styledPostRefusal,
  styledPostTextSize,
} from "@/lib/post-backgrounds";
import { postSchema } from "@/lib/validations";

// The limit of a colored-background text post: one shared constant, the same count on the client and the server.

const ok = { mediaType: "NONE", hasEvent: false, isRepostOrShare: false };

describe("STYLED_POST_MAX_CHARS", () => {
  it("is 30,000 (about 5,000 words), under the 50,000 every post already allows", () => {
    expect(STYLED_POST_MAX_CHARS).toBe(30000);
    expect(STYLED_POST_MAX_CHARS).toBeLessThan(50000);
  });

  it("is accepted at the limit and refused one over", () => {
    expect(styledPostRefusal({ ...ok, content: "x".repeat(STYLED_POST_MAX_CHARS) })).toBeNull();
    expect(styledPostRefusal({ ...ok, content: "x".repeat(STYLED_POST_MAX_CHARS + 1) })).toBe("background_too_long");
  });

  it("refuses empty and whitespace-only text, and ignores surrounding whitespace", () => {
    expect(styledPostRefusal({ ...ok, content: "" })).toBe("background_not_allowed");
    expect(styledPostRefusal({ ...ok, content: " \n\t " })).toBe("background_not_allowed");
    expect(styledPostRefusal({ ...ok, content: `\n  ${"x".repeat(STYLED_POST_MAX_CHARS)}  \n` })).toBeNull();
  });

  it("counts a browser's CRLF line breaks as one character", () => {
    const content = "ab\r\n".repeat(STYLED_POST_MAX_CHARS / 3); // 3 characters per line once normalised
    expect(styledPostRefusal({ ...ok, content })).toBeNull();
  });

  it("counts multi-byte and right-to-left text by UTF-16 length, like the textarea", () => {
    const arabic = "م";
    const emoji = "\u{1F600}"; // 2 UTF-16 units
    expect(styledPostRefusal({ ...ok, content: arabic.repeat(STYLED_POST_MAX_CHARS) })).toBeNull();
    expect(styledPostRefusal({ ...ok, content: arabic.repeat(STYLED_POST_MAX_CHARS + 1) })).toBe("background_too_long");
    expect(styledPostRefusal({ ...ok, content: emoji.repeat(STYLED_POST_MAX_CHARS / 2) })).toBeNull();
    expect(styledPostRefusal({ ...ok, content: emoji.repeat(STYLED_POST_MAX_CHARS / 2 + 1) })).toBe("background_too_long");
  });

  it("does not limit a video's caption", () => {
    expect(styledPostRefusal({ ...ok, mediaType: "VIDEO", content: "x".repeat(STYLED_POST_MAX_CHARS * 2) })).toBeNull();
  });
});

describe("postSchema content (every post)", () => {
  it("keeps its own 50,000 cap and normalises CRLF to LF", () => {
    expect(postSchema.safeParse({ content: "x".repeat(50000) }).success).toBe(true);
    expect(postSchema.safeParse({ content: "x".repeat(50001) }).success).toBe(false);
    expect(postSchema.parse({ content: "  a\r\nb\rc  " }).content).toBe("a\nb\nc");
  });

  it("lets a maximum-length styled text full of line breaks through the schema", () => {
    const content = "\r\n".repeat(STYLED_POST_MAX_CHARS - 1) + "x"; // 60,000 raw characters, 30,000 once normalised
    expect(postSchema.safeParse({ content, mediaType: "NONE" }).success).toBe(true);
  });
});

describe("styledPostTextSize at any length", () => {
  it("is cheap and stable for the longest text", () => {
    const text = "word ".repeat(STYLED_POST_MAX_CHARS / 5);
    const started = Date.now();
    const size = styledPostTextSize(text);
    expect(Date.now() - started).toBeLessThan(200);
    expect(size).toEqual({ fontSizeRem: 1, lineHeight: 1.5, maxLines: 10, align: "start" });
  });

  it("never goes below 1rem and switches to start alignment past the long-text weight", () => {
    expect(styledPostTextSize("x".repeat(STYLED_LONG_TEXT_WEIGHT)).align).toBe("center");
    expect(styledPostTextSize("x".repeat(STYLED_LONG_TEXT_WEIGHT + 1)).align).toBe("start");
    expect(styledPostTextSize("x".repeat(STYLED_POST_MAX_CHARS)).fontSizeRem).toBeGreaterThanOrEqual(1);
  });
});

describe("styledPostTextSize: posts within the old 220-character cap look exactly as before", () => {
  // The original tiers, verbatim.
  function legacy(text: string) {
    const trimmed = text.trim();
    const weight = trimmed.length + (trimmed.match(/\n/g) ?? []).length * 20;
    if (weight <= 40) return { fontSizeRem: 1.875, lineHeight: 1.2, maxLines: 6 };
    if (weight <= 90) return { fontSizeRem: 1.5, lineHeight: 1.25, maxLines: 8 };
    if (weight <= 150) return { fontSizeRem: 1.25, lineHeight: 1.3, maxLines: 10 };
    return { fontSizeRem: 1.125, lineHeight: 1.35, maxLines: 12 };
  }
  const samples = [
    "Hi!",
    "x".repeat(60),
    "x".repeat(220),
    "a\nb\nc\nd",
    "Roses are red\nViolets are blue\nSugar is sweet\nAnd so are you\n".repeat(3).slice(0, 220),
    "\n".repeat(40) + "x",
    "x\n".repeat(110), // 220 chars, 110 breaks: weight over 2,000
    "line\n".repeat(44),
  ];
  it("keeps the old tier, centred, for every text of 220 characters or less", () => {
    for (const text of samples) {
      expect(text.trim().length).toBeLessThanOrEqual(220);
      const { align, ...size } = styledPostTextSize(text);
      expect(size).toEqual(legacy(text));
      expect(align).toBe("center");
    }
  });

  it("switches to the long tier only past 220 characters with enough weight", () => {
    expect(styledPostTextSize("x".repeat(221)).align).toBe("center");
    expect(styledPostTextSize("x\n".repeat(111)).align).toBe("start");
  });
});
