import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

function read(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

const LANGS = ["en", "es", "fr", "de", "it", "pt", "sw", "hi", "ar"] as const;

describe("suggested backgrounds: the server is unchanged and never trusts the client", () => {
  it("the key allow-list is still the catalogue's z.enum", () => {
    const validations = read("src/lib/validations.ts");
    expect(validations).toMatch(/postBackgroundKeySchema\s*=\s*z\.enum\(POST_BACKGROUND_KEYS\)/);
    expect(validations).not.toMatch(/suggest-post-background|suggest-background/);
  });

  it("no server file imports the suggestion helper or its preference", () => {
    for (const file of ["src/app/actions/posts.ts", "src/app/actions/circles.ts", "src/app/actions/stories.ts", "src/lib/validations.ts"]) {
      expect(read(file), file).not.toMatch(/suggest-post-background|suggest-background-pref|suggest-background-words/);
    }
  });

  it("the server still applies styledPostRefusal on create and edit", () => {
    const posts = read("src/app/actions/posts.ts");
    expect(posts).toMatch(/styledPostRefusal\(/);
  });

  it("editing an existing post never reaches the suggestion code", () => {
    expect(read("src/components/post-card.tsx")).not.toMatch(/suggest-post-background|suggest-background/);
  });
});

describe("suggested backgrounds: no network, no analytics, no draft text leaving the device", () => {
  it.each(["src/lib/suggest-post-background.ts", "src/lib/suggest-background-words.ts", "src/lib/suggest-background-pref.ts", "src/components/background-suggestion-chip.tsx", "src/lib/use-settled-value.ts"])(
    "%s has no fetch, beacon, analytics or logging",
    (file) => {
      const source = read(file);
      expect(source).not.toMatch(/\bfetch\s*\(|sendBeacon|XMLHttpRequest|WebSocket|posthog|captureError|console\./i);
      expect(source).not.toMatch(/dangerouslySetInnerHTML|innerHTML|eval\(/);
    },
  );
});

describe("suggested backgrounds: composer wiring", () => {
  const composer = read("src/components/post-composer.tsx");

  it("uses the pure decision, the preference and a settled (debounced) text", () => {
    expect(composer).toMatch(/decideBackgroundSuggestion\(/);
    expect(composer).toMatch(/useSuggestBackgroundPref\(\)/);
    expect(composer).toMatch(/useSettledValue\(suggestionText, 800\)/);
    expect(composer).toMatch(/shouldReevaluate\(/);
  });

  it("a person's own pick, removal or 'No thanks' marks the draft dismissed", () => {
    expect(composer).toMatch(/setBgDismissed\(true\)/);
    // The picker's onChange path:
    expect(composer).toMatch(/setBackground\(next\);\s*\/\/[^\n]*\n\s*setBgDismissed\(true\)/);
  });

  it("never auto-applies while the text box has focus, with no viewport guesswork", () => {
    expect(composer).not.toMatch(/visualViewport/);
    expect(composer).toMatch(/onFocus=\{handleContentFocus\}/);
    expect(composer).toMatch(/onBlur=\{handleContentBlur\}/);
    expect(composer).toMatch(/bgDecision\.action !== "auto-apply" \|\| focused \|\| !blurSettled \|\| showBackgrounds/);
    expect(composer).toMatch(/setTimeout\(\(\) => setBlurSettled\(true\), 900\)/);
  });

  it("skips the automatic background near a tap on ANY toolbar button and while a submit is in flight", () => {
    expect(composer).toMatch(/onPointerDownCapture/);
    expect(composer).toMatch(/closest\("button, \[role='button'\]"\)/);
    expect(composer).not.toMatch(/closest\('button\[type="submit"\]'\)/);
    expect(composer).toMatch(/lastButtonPointerRef\.current < 1200/);
    expect(composer).toMatch(/attempts\(\)\.isLocked\(\)\s*\|\|\s*active === contentRef\.current/);
  });

  it("an automatic background is dropped (and never sent) once the draft stops being text only or is too long", () => {
    expect(composer).toMatch(/const autoDropped = autoBackgroundActive && \(!textOnly \|\| autoOverMax\)/);
    expect(composer).toMatch(/const activeBackground = canStyle && !autoDropped \? background : null/);
    expect(composer).toMatch(/const textBackground = textOnly && !autoOverMax \? background : null/);
    // dropped for good: counts as dismissed, so removing the attachment does not bring it back
    expect(composer).toMatch(/if \(!autoDropped\) return;[\s\S]*?setBackground\(null\);\s*setAutoKey\(null\);\s*setBgDismissed\(true\)/);
  });

  it("an automatic background never truncates; a picked one shows the limit message", () => {
    expect(composer).toMatch(/maxLength=\{textBackground && !autoBackgroundActive \? STYLED_POST_MAX_CHARS : 50000\}/);
    expect(composer).toMatch(/background_too_long, \{ max: STYLED_POST_MAX_CHARS \}/);
  });

  it("the pill floats over the text box only while it is NOT focused (no slot, no gap, never over typing)", () => {
    expect(composer).not.toMatch(/min-h-\[3\.25rem\]/);
    expect(composer).toMatch(/<div className="relative">/);
    expect(composer).toMatch(/\{suggestOn && textOnly && !focused && \(\s*<div className="pointer-events-none absolute inset-x-1\.5 bottom-1 flex justify-end"/);
    expect((composer.match(/<BackgroundSuggestionChip\s+mode="(?:applied|suggest)"\s+compact/g) ?? []).length).toBe(2);
    // the blur-settled auto-apply chain starts only from the text box's own blur, never from a click on the pill
    expect((composer.match(/setBlurSettled\(true\)/g) ?? []).length).toBe(1);
    expect(composer).toMatch(/function handleContentBlur\(\)[\s\S]*?setBlurSettled\(true\)/);
    const chip = read("src/components/background-suggestion-chip.tsx");
    // root and every child keep focus; the root takes no pointer events, only the buttons do
    expect(chip).toMatch(/onMouseDown=\{keepFocus\}\s*className=\{cn\(\s*"mt-2 flex/);
    expect(chip).toMatch(/compact &&\s*"pointer-events-none mt-0 h-10/);
    expect(chip).toMatch(/pointer-events-auto relative min-h-10/);
    expect((chip.match(/onMouseDown=\{keepFocus\}/g) ?? []).length).toBeGreaterThanOrEqual(5);
    // 44px target by extending DOWN only (to the box edge): never up into the text, never sideways onto a neighbour
    expect(chip).toMatch(/after:inset-x-0 after:top-0 after:-bottom-1/);
    expect(chip).not.toMatch(/after:-inset-y/);
    expect(chip).toMatch(/flex-nowrap/);
    expect(chip).toMatch(/truncate/);
  });

  it("the limit message needs an attempt to go past the limit, not just reaching it exactly", () => {
    expect(composer).toMatch(/limitHit && styledLength >= STYLED_POST_MAX_CHARS && \(/);
    expect(composer).toMatch(/kept \+ incoming > STYLED_POST_MAX_CHARS\) setLimitHit\(true\)/);
    expect(composer).toMatch(/onBeforeInput=\{handleBeforeInput\}/);
    expect(composer).toMatch(/setLimitHit\(false\)/);
  });

  it("replaced text swaps or drops an automatic background, never a picked one, and without counting as dismissed", () => {
    expect(composer).toMatch(/autoBackgroundActive && !isPending/);
    expect(composer).toMatch(/if \(autoWanted\.key === autoKey\) return;/);
    expect(composer).toMatch(/setBackground\(null\);\s*setAutoKey\(null\);\s*setAutoUsed\(false\);\s*\}, \[autoWanted, autoKey\]\)/);
    const story = read("src/components/story-upload-modal.tsx");
    expect(story).toMatch(/autoFollow === -1 \? autoPrev : autoFollow/);
    expect(story).toMatch(/colorState\?\.auto && !colorState\.touched/);
  });

  it("the per-draft state is reset at once when the composer clears after a post", () => {
    const calls = composer.match(/setSuggestionText\(""\);\s*resetSuggestionState\(\);/g) ?? [];
    expect(calls).toHaveLength(2);
    expect(composer).toMatch(/function resetSuggestionState\(\)[\s\S]*?clearTimeout\(blurTimerRef\.current\)[\s\S]*?setBgDismissed\(false\)[\s\S]*?setAutoUsed\(false\)/);
  });

  it("a failed-post draft that comes back is not given an automatic background", () => {
    expect(composer).toMatch(/setBgDismissed\(true\);\s*\n\s*setAutoKey\(null\)/);
  });
});

describe("suggested backgrounds: chip accessibility", () => {
  const chip = read("src/components/background-suggestion-chip.tsx");

  it("is made of real buttons with accessible names that never take focus", () => {
    expect(chip).toMatch(/<button/);
    expect(chip).toMatch(/aria-label=\{primaryLabel\}/);
    expect(chip).toMatch(/aria-label=\{dismissLabel\}/);
    expect(chip).toMatch(/onMouseDown=\{keepFocus\}/);
    expect(chip).toMatch(/e\.preventDefault\(\)/);
    expect(chip).toMatch(/min-h-11/);
  });

  it("has no animation of its own (nothing to reduce) and is direction-neutral", () => {
    expect(chip).not.toMatch(/animate-|transition|@keyframes/);
    expect(chip).not.toMatch(/\b(ml|mr|pl|pr|left|right)-\d/);
  });
});

describe("suggested backgrounds: Story and Settings", () => {
  it("the Story composer takes its palette from the one the suggestion picks from", () => {
    const story = read("src/components/story-upload-modal.tsx");
    expect(story).toMatch(/TEXT_STORY_BACKGROUNDS[^=]*=\s*STORY_PALETTE/);
    expect(story).toMatch(/suggestStoryBackground\(/);
    expect(story).toMatch(/useSuggestBackgroundPref\(\)/);
  });

  it("Settings has the toggle", () => {
    const page = read("src/app/settings/page.tsx");
    expect(page).toMatch(/<SuggestBackgroundSetting \/>/);
    expect(read("src/components/suggest-background-setting.tsx")).toMatch(/role="switch"/);
  });

  it.each(LANGS)("%s has every suggestion string (feed + settings)", async (lang) => {
    const feedModule = await import(`@/lib/i18n/${lang}/feed`);
    const settingsModule = await import(`@/lib/i18n/${lang}/settings`);
    const feed = "feedEn" in feedModule ? feedModule.feedEn : feedModule.feed;
    const settings = "settingsEn" in settingsModule ? settingsModule.settingsEn : settingsModule.settings;
    for (const key of ["suggested", "apply", "applyLabel", "dismiss", "dismissLabel", "autoApplied", "remove", "removeLabel"] as const) {
      expect(typeof feed.composer.background[key], `${lang} composer ${key}`).toBe("string");
      expect(feed.composer.background[key].length).toBeGreaterThan(2);
    }
    for (const key of ["suggested", "apply", "applyLabel", "dismiss", "dismissLabel", "autoApplied", "undo", "undoLabel"] as const) {
      expect(feed.stories.upload.suggest[key].length, `${lang} story ${key}`).toBeGreaterThan(1);
    }
    for (const key of ["heading", "intro", "label", "hintOn", "hintOff", "device"] as const) {
      expect(settings.suggestBackgrounds[key].length, `${lang} settings ${key}`).toBeGreaterThan(1);
    }
    expect(feed.composer.background.suggested).toContain("{name}");
    expect(feed.composer.background.autoApplied).toContain("{name}");
    expect(feed.composer.background.applyLabel).toContain("{name}");
    expect(feed.composer.background.removeLabel).toContain("{name}");
  });
});

describe("suggested backgrounds: the per-device preference", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  function stubStorage(initial: Record<string, string> = {}, broken = false) {
    const store = new Map(Object.entries(initial));
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => {
          if (broken) throw new Error("blocked");
          return store.get(k) ?? null;
        },
        setItem: (k: string, v: string) => {
          if (broken) throw new Error("blocked");
          store.set(k, v);
        },
      },
    });
    return store;
  }

  it("parses: default on, only '0' is off", async () => {
    const { parseSuggestBackgroundPref } = await import("@/lib/suggest-background-pref");
    expect(parseSuggestBackgroundPref(null)).toBe(true);
    expect(parseSuggestBackgroundPref("1")).toBe(true);
    expect(parseSuggestBackgroundPref("garbage")).toBe(true);
    expect(parseSuggestBackgroundPref("0")).toBe(false);
  });

  it("persists the choice to localStorage and notifies listeners", async () => {
    const store = stubStorage();
    const mod = await import("@/lib/suggest-background-pref");
    mod.setSuggestBackgroundPref(false);
    expect(store.get(mod.SUGGEST_BACKGROUND_STORAGE_KEY)).toBe("0");
    mod.setSuggestBackgroundPref(true);
    expect(store.get(mod.SUGGEST_BACKGROUND_STORAGE_KEY)).toBe("1");
  });

  it("reads a stored off on the next page load, and a stored on", async () => {
    stubStorage({ "yukon3t:suggestPostBackgrounds": "0" });
    const off = await import("@/lib/suggest-background-pref");
    expect(off.readSuggestBackgroundPref()).toBe(false);
    vi.resetModules();
    stubStorage({});
    const fresh = await import("@/lib/suggest-background-pref");
    expect(fresh.readSuggestBackgroundPref()).toBe(true);
  });

  it("sees another tab's change through the storage event, and detaches with the last subscriber", async () => {
    const handlers = new Map<string, (e: unknown) => void>();
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
      addEventListener: (name: string, fn: (e: unknown) => void) => handlers.set(name, fn),
      removeEventListener: (name: string) => handlers.delete(name),
    });
    const mod = await import("@/lib/suggest-background-pref");
    expect(mod.readSuggestBackgroundPref()).toBe(true);
    let notified = 0;
    const unsubscribe = mod.subscribeSuggestBackgroundPref(() => notified++);
    expect(handlers.has("storage")).toBe(true);
    handlers.get("storage")!({ key: mod.SUGGEST_BACKGROUND_STORAGE_KEY, newValue: "0" });
    expect(mod.readSuggestBackgroundPref()).toBe(false);
    expect(notified).toBe(1);
    handlers.get("storage")!({ key: "something-else", newValue: "1" });
    expect(mod.readSuggestBackgroundPref()).toBe(false);
    handlers.get("storage")!({ key: mod.SUGGEST_BACKGROUND_STORAGE_KEY, newValue: "1" });
    expect(mod.readSuggestBackgroundPref()).toBe(true);
    unsubscribe();
    expect(handlers.has("storage")).toBe(false);
  });

  it("never throws when storage is unavailable", async () => {
    stubStorage({}, true);
    const mod = await import("@/lib/suggest-background-pref");
    expect(() => mod.setSuggestBackgroundPref(false)).not.toThrow();
  });

  it("the Settings toggle writes through setSuggestBackgroundPref", () => {
    const source = read("src/components/suggest-background-setting.tsx");
    expect(source).toMatch(/setSuggestBackgroundPref\(!on\)/);
    expect(source).toMatch(/aria-checked=\{on\}/);
  });
});
