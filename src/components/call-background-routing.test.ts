import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { CALL_BACKGROUND_IDS } from "@/lib/call-background";

// Source guards for video backgrounds (call-background.ts): where the picker may appear, that only our own outgoing
// video is ever touched, and the picker's accessibility rules. Wording in all nine languages.

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

function sourceFiles(dir: string, out: string[] = []) {
  for (const name of readdirSync(path.join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(path.join(ROOT, rel)).isDirectory()) {
      if (name !== "generated") sourceFiles(rel, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(rel);
    }
  }
  return out;
}

describe("where backgrounds apply", () => {
  const files = sourceFiles("src");

  it("only use-call-background.ts changes Daily input settings (so never a remote participant's video)", () => {
    const callers = files.filter((f) => /\bupdateInputSettings\s*\(/.test(read(f)));
    expect(callers).toEqual(["src/lib/use-call-background.ts"]);
  });

  it("the picker is mounted only for a Collab session (Prebuilt) and on the Collab page", () => {
    const users = files.filter((f) => read(f).includes("<CallBackgroundControl")).sort();
    expect(users).toEqual(["src/components/collab-session-room.tsx", "src/components/global-call-frame.tsx"]);
    const frame = read("src/components/global-call-frame.tsx");
    expect(frame).toMatch(/session\.collab && \(session\.renderer \?\? "prebuilt"\) === "prebuilt" && \(/);
    for (const f of users) expect(read(f)).toMatch(/renderer="prebuilt"/);
  });

  it("call-object surfaces (1:1 calls, live streams) don't use it until the CSP decision", () => {
    for (const f of ["src/components/direct-call-frame.tsx", "src/components/live-video-frame.tsx", "src/components/live-stream-preview-embed.tsx"]) {
      expect(read(f), f).not.toMatch(/call-background|inputSettings/);
    }
  });

  it("join() carries the stored choice, and reading it can never stop the join", () => {
    const callFrame = read("src/components/call-frame.tsx");
    expect(callFrame).toMatch(/inputSettings = initialInputSettingsRef\.current\?\.\(browser\);\n\s*\} catch \{/);
    expect(callFrame).toContain("...(inputSettings ? { inputSettings } : {})");
  });
});

describe("picker accessibility", () => {
  const control = read("src/components/call-background-control.tsx");

  it("one radio group, named options with a check mark, 44px targets, roving tab stop", () => {
    expect(control).toContain('role="radiogroup"');
    expect(control).toContain('role="radio"');
    expect(control).toContain("aria-checked={checked}");
    expect(control).toContain("tabIndex={checked ? 0 : -1}");
    expect(control).toContain("<Check ");
    expect(control).toContain("{name}");
    expect(control).toMatch(/min-h-11/);
    expect(control).toMatch(/h-11 w-11/);
    expect(control).toContain("nextCallBackgroundOption(selected, e.key, rtl, options)");
  });

  it("a Sheet (focus in, Escape, focus back to the button), no animation of its own", () => {
    expect(control).toContain("<Sheet ");
    expect(control).not.toMatch(/from "motion|animate-|transition=\{/);
  });

  it("failures are announced", () => {
    expect(control).toMatch(/role="alert"[^>]*>\s*\{text\.failed\}/);
    expect(control).toMatch(/role="alert"[^>]*>\s*\{text\.photoErrors\[photoError\]\}/);
    expect(control).toMatch(/role="status"[^>]*>\s*\{text\.photoProcessing\}/);
  });

  it("your photo: its own radio with a thumbnail, Choose / Change / Remove as 44px labelled buttons", () => {
    expect(control).toContain("callBackgroundOptions(hasCustom)");
    expect(control).toContain("nextCallBackgroundOption(selected, e.key, rtl, options)");
    expect(control).toContain('photo={id === "custom" ? customPreview : null}');
    expect(control).toMatch(/<img src=\{photo\} alt="" className="[^"]*object-cover/);
    for (const label of ["text.choosePhoto", "text.changePhoto", "text.removePhoto"]) expect(control).toContain(`{${label}}`);
    expect(control.match(/data-call-background-photo="(choose|change|remove)"[\s\S]{0,400}?min-h-11/g)?.length).toBe(3);
    expect(control).toContain("aria-label={text.photoInputLabel}");
    // Focus isn't lost when Remove's own button goes away.
    expect(control).toContain("chooseButtonRef.current?.focus()");
  });
});

describe("wording", () => {
  it("every language names every option and fills every line", () => {
    for (const locale of SUPPORTED_LOCALES) {
      const t = DICTIONARIES[locale].calls.background;
      for (const id of CALL_BACKGROUND_IDS) expect(t.names[id]?.trim(), `${locale} ${id}`).toBeTruthy();
      expect(Object.keys(t.names).sort()).toEqual([...CALL_BACKGROUND_IDS].sort());
      expect(new Set(Object.values(t.names)).size, locale).toBe(CALL_BACKGROUND_IDS.length);
      for (const [key, value] of Object.entries(t)) {
        if (typeof value === "string") expect(value.trim(), `${locale} ${key}`).not.toBe("");
      }
    }
  });

  it("every language words every photo refusal and the photo's privacy line", () => {
    const reasons = ["too_large", "unsupported", "animated", "dimensions", "unreadable", "failed"].sort();
    for (const locale of SUPPORTED_LOCALES) {
      const t = DICTIONARIES[locale].calls.background;
      expect(Object.keys(t.photoErrors).sort(), locale).toEqual(reasons);
      for (const [key, value] of Object.entries(t.photoErrors)) expect(value.trim(), `${locale} ${key}`).not.toBe("");
      for (const key of ["choosePhoto", "changePhoto", "removePhoto", "photoInputLabel", "photoProcessing", "photoPrivacy", "photoNotSaved"] as const) {
        expect(t[key].trim(), `${locale} ${key}`).not.toBe("");
      }
      if (locale !== "en") {
        expect(t.photoPrivacy, locale).not.toBe(DICTIONARIES.en.calls.background.photoPrivacy);
        expect(t.names.custom, locale).not.toBe(DICTIONARIES.en.calls.background.names.custom);
      }
      // The size limit the checks use is the one people are told.
      expect(t.photoErrors.too_large, locale).toMatch(/15/);
    }
  });

  it("Spanish speaks to the reader as tú", () => {
    const es = JSON.stringify(DICTIONARIES.es.calls.background);
    expect(es).not.toMatch(/\busted\b|\bsu video\b/i);
    expect(es).toMatch(/\btu video\b/);
    expect(DICTIONARIES.es.calls.background.photoPrivacy).toMatch(/\bTu foto\b/);
  });
});
