import { describe, expect, it } from "vitest";
import { HANDLED_CALL_LAUNCH_URL_KEY, claimCallLaunchUrl } from "./call-launch-url";

function storage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map };
}

const ACCEPT = "yukon3t://call?callId=c1&action=accept";

describe("claimCallLaunchUrl (Android call notification launch URL)", () => {
  it("is acted on the first time only: every later page load (a reload) reads the same start intent again", () => {
    const s = storage();
    expect(claimCallLaunchUrl(ACCEPT, s)).toBe(true);
    expect(s.map.get(HANDLED_CALL_LAUNCH_URL_KEY)).toBe(ACCEPT);
    expect(claimCallLaunchUrl(ACCEPT, s)).toBe(false);
    expect(claimCallLaunchUrl(ACCEPT, s)).toBe(false);
  });

  it("a different launch URL is new", () => {
    const s = storage();
    claimCallLaunchUrl(ACCEPT, s);
    expect(claimCallLaunchUrl("yukon3t://call?callId=c2&action=accept", s)).toBe(true);
  });

  it("never acts when the claim can't be remembered (no answer without a tap)", () => {
    expect(claimCallLaunchUrl(ACCEPT, null)).toBe(false);
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
    };
    expect(claimCallLaunchUrl(ACCEPT, throwing)).toBe(false);
    const dropsWrites = { getItem: () => null, setItem: () => {} };
    expect(claimCallLaunchUrl(ACCEPT, dropsWrites)).toBe(false);
  });
});
