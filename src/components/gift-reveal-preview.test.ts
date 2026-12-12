import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { dictionaryFor } from "@/lib/i18n/dictionaries";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("gift reveal preview", () => {
  const reveal = read("src/components/gift-reveal.tsx");
  const css = read("src/app/globals.css");

  it("offers a user-initiated Play animation only in the preview, only while reduced motion is on", () => {
    expect(reveal).toContain('const canForcePlay = mode === "preview" && osReduce && !forcePlay;');
    expect(reveal).toContain('const reduce = osReduce && !(mode === "preview" && forcePlay);');
    expect(reveal).toContain("data-reveal-play");
    expect(reveal).toContain("m.preview.playAnimation");
  });

  it("the reveal's CSS motion is not gated by the OS media query (JS plan decides, so Play animation can run)", () => {
    const stageStart = css.indexOf(".gift-stage {");
    const revealEnd = css.indexOf("@keyframes gift-reveal-climax");
    const region = css.slice(stageStart, revealEnd);
    expect(region).not.toContain("@media (prefers-reduced-motion");
    expect(css).toContain(".gift-fx-still .gift-stage-halo");
  });

  it("a long gift name wraps and is never squeezed or clipped", () => {
    expect(reveal).toMatch(/gift-reveal-name[^"]*shrink-0[^"]*break-words/);
    expect(css).toMatch(/\.gift-reveal-name \{[^}]*overflow: clip;/);
    expect(reveal).toContain("[&>*]:shrink-0");
  });

  it("the hero keeps a minimum height so the whole art shows on a phone", () => {
    expect(reveal).toContain("min-h-[clamp(15rem,36dvh,26rem)]");
  });

  it("the preview shows an empty, placeholder-styled message, never pre-written text, in every language", () => {
    expect(read("src/components/gift-marketplace.tsx")).toContain("message={null}");
    for (const locale of SUPPORTED_LOCALES) {
      const g = dictionaryFor(locale).gifts as unknown as { messagePlaceholder: string; market: { preview: Record<string, string> } };
      expect(g.market.preview.sampleMessage).toBeUndefined();
      expect(g.market.preview.playAnimation.length).toBeGreaterThan(0);
      expect(g.messagePlaceholder.length).toBeGreaterThan(0);
    }
  });

  it("an art-only toggle hides the text but leaves the stage, Replay state, mute and close alone", () => {
    expect(reveal).toContain("data-reveal-art-only");
    expect(reveal).toContain("aria-expanded={!artOnly}");
    expect(reveal).toContain("aria-label={artOnly ? t.open.showText : t.open.hideText}");
    expect(reveal).toContain("h-11 w-11");
    expect(reveal).toContain('artOnly ? "hidden" : "flex"');
    // Only layout changes: the toggle never touches playKey, so the animation is not restarted or interrupted.
    expect(reveal).toMatch(/onClick=\{\(\) => setArtOnly\(\(v\) => !v\)\}/);
    expect(reveal).toContain("end-[6.75rem]");
    expect(reveal).toContain("inert={artOnly}");
    expect(reveal).toContain("revealFocusTarget(visible");
    expect(reveal).toMatch(/setForcePlay\(true\);[^}]*sound\.replay\(\);/);
    expect(reveal).toContain("--reveal-safe-top");
    for (const locale of SUPPORTED_LOCALES) {
      const open = (dictionaryFor(locale).gifts as unknown as { open: { hideText: string; showText: string } }).open;
      expect(open.hideText.length).toBeGreaterThan(0);
      expect(open.showText.length).toBeGreaterThan(0);
      expect(open.hideText).not.toBe(open.showText);
    }
  });
});
