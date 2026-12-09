import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source guards: the feed card renders a preview, expands in place without navigation, and nothing outside it sends a
// long post's whole body somewhere it shouldn't go.

const read = (path: string) => readFileSync(path, "utf8");

describe("long post rendering", () => {
  it("styled posts expand in place with a button, not a link to the post", () => {
    const src = read("src/components/styled-post-text.tsx");
    expect(src).toContain("clampPostText");
    expect(src).toContain("aria-expanded");
    expect(src).toContain("aria-controls");
    expect(src).not.toContain("next/link");
    expect(src).not.toMatch(/router\.(push|replace)|history.(push|replace)State/);
  });

  it("plain posts use the same preview helper and fold back without a history entry", () => {
    const src = read("src/components/truncated-text.tsx");
    expect(src).toContain("clampPostText");
    expect(src).toContain("aria-expanded");
    expect(src).not.toMatch(/router\.(push|replace)|history.(push|replace)State/);
  });

  it("the post card shows the whole text only on the post's own page", () => {
    const src = read("src/components/post-card.tsx");
    expect(src).toContain("clamp={!fullText}");
    expect(src).toContain("maxLength={fullText ? Number.POSITIVE_INFINITY : undefined}");
  });

  it("the composer, the edit box and the server share STYLED_POST_MAX_CHARS", () => {
    expect(read("src/components/post-composer.tsx")).toContain("maxLength={textBackground && !autoBackgroundActive ? STYLED_POST_MAX_CHARS : 50000}");
    expect(read("src/components/post-card.tsx")).toContain("STYLED_POST_MAX_CHARS");
    expect(read("src/lib/post-backgrounds.ts")).toContain("STYLED_POST_MAX_CHARS = 30000");
    expect(read("src/app/actions/posts.ts")).toContain("styledPostRefusal");
    expect(read("src/app/actions/circles.ts")).toContain("styledPostRefusal");
  });

  it("the post-created notifications carry no text, and a report preview is capped", () => {
    expect(read("src/lib/post-created.ts")).not.toMatch(/post\.content/);
    expect(read("src/lib/report-content-preview.ts")).toContain("cap(post.content)");
  });

  it("the text embedded for search is capped", () => {
    expect(read("src/lib/embeddings.ts")).toContain("input.slice(0, 8000)");
  });

  it("the live-typing emoji suggestions only look at the last stretch of a long text", () => {
    expect(read("src/lib/emoji-suggestions.ts")).toContain("slice(-EMOJI_SUGGESTION_WINDOW_CHARS)");
  });
});
