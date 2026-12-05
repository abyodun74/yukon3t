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
    expect(control).toContain("nextCallBackgroundOption(selected, e.key, rtl)");
  });

  it("a Sheet (focus in, Escape, focus back to the button), no animation of its own", () => {
    expect(control).toContain("<Sheet ");
    expect(control).not.toMatch(/from "motion|animate-|transition=\{/);
  });

  it("failures are announced", () => {
    expect(control).toMatch(/role="alert"[^>]*>\s*\{text\.failed\}/);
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

  it("Spanish speaks to the reader as tú", () => {
    const es = JSON.stringify(DICTIONARIES.es.calls.background);
    expect(es).not.toMatch(/\busted\b|\bsu video\b/i);
    expect(es).toMatch(/\btu video\b/);
  });
});
