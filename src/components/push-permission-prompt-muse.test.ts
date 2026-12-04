import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for "Turn on notifications?" on Muse (push-permission-prompt.tsx): the onboarding marker is read and
// stripped before anything else, Muse asks only on that arrival, and the same per-account record and session check
// as Home are used. The decision itself is tested in src/lib/push-permission.test.ts.
const source = readFileSync(path.join(process.cwd(), "src/components/push-permission-prompt.tsx"), "utf8");

describe("PushPermissionPrompt on Muse", () => {
  it("strips the marker synchronously, before the delayed check", () => {
    const strip = source.indexOf("url.searchParams.delete(ONBOARDED_MARKER)");
    const timer = source.indexOf("setTimeout(");
    expect(strip).toBeGreaterThan(-1);
    expect(strip).toBeLessThan(timer);
    expect(source).toMatch(/window\.history\.replaceState\(window\.history\.state, "", url\.toString\(\)\)/);
  });

  it("returns early on a Muse visit without the marker, so a later visit never asks", () => {
    expect(source).toMatch(/const museArrival = pathname === PUSH_ASK_MUSE_PATH && arrivedFromOnboarding;/);
    expect(source).toMatch(/if \(pathname === PUSH_ASK_MUSE_PATH && !museArrival\) return;/);
  });

  it("uses the same record and rules as Home, plus the call/live check", () => {
    expect(source).toMatch(/record: readRecord\(userId\)/);
    expect(source).toMatch(/museArrival,/);
    expect(source).toMatch(/ongoingSession: ongoingRef\.current/);
    expect(source).toMatch(/writeRecord\(userId, now\)/);
  });
});
