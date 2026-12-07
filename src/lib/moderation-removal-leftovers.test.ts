import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Leftovers of the 2026-12-07 moderation removal (CLAUDE.md "Moderation gate"): text is no longer checked, so these
// can't come back unnoticed.
const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

describe("moderation removal leftovers", () => {
  it("no 'held for review' strings for posts / Muses in any language", () => {
    const dir = path.join(root, "src/lib/i18n");
    const langs = readdirSync(dir).filter((name) => existsSync(path.join(dir, name, "shell.ts")));
    expect(langs.length).toBe(9);
    for (const lang of langs) {
      expect(read(`src/lib/i18n/${lang}/shell.ts`), lang).not.toMatch(/\b(postHeld|museHeld)\b/);
    }
  });

  it("text-only actions no longer list a 'moderation' error they can't return", () => {
    for (const file of [
      "src/app/actions/challenges.ts",
      "src/app/actions/circle-event-organizer.ts",
      "src/app/actions/circle-events.ts",
      "src/app/actions/polls.ts",
      "src/app/actions/gifts.ts",
    ]) {
      expect(read(file), file).not.toContain('"moderation"');
    }
  });

  it("no removed video-review cron left behind", () => {
    for (const name of ["moderate-videos", "moderate-long-videos"]) {
      expect(existsSync(path.join(root, "src/app/api/cron", name)), name).toBe(false);
      expect(existsSync(path.join(root, "netlify/functions", `${name}.mts`)), name).toBe(false);
    }
    expect(read("src/app/api/cron/process-live-stream-recordings/route.ts")).not.toContain("moderate-long-videos");
    expect(read("netlify.toml")).not.toMatch(/moderate-(long-)?videos|HIVE_/);
  });
});
