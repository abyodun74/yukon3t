import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The onboarding gate every landing passes through. Sign-in (password, magic link, Google, Apple, device check) and
// the end of sign-up/verification all land on /home, /onboarding or /sign-in; /home, /muse and the other member pages
// call getOnboardedUserOrRedirect, which sends an incomplete profile to /onboarding whether the account is new or not.
// "New accounts land on Muse" (src/lib/post-onboarding-landing.ts) changes only where completeOnboarding sends a
// finished profile, never this gate.

const { requireViewer, requestPath, AuthError } = vi.hoisted(() => {
  class AuthError extends Error {}
  return { requireViewer: vi.fn(), requestPath: { value: null as string | null }, AuthError };
});
vi.mock("@/lib/auth-guards", () => ({ requireViewer: () => requireViewer(), AuthError }));
// The page the proxy recorded (REQUEST_PATH_HEADER), already through returnPathFromRequestPath.
vi.mock("@/lib/return-path-server", async () => {
  const { returnPathFromRequestPath } = await import("@/lib/return-path");
  return { currentRequestReturnPath: async () => returnPathFromRequestPath(requestPath.value) };
});
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { getOnboardedUserOrRedirect } = await import("@/lib/page-guards");
const { NEW_ACCOUNT_MUSE_LANDING_FROM } = await import("@/lib/post-onboarding-landing");

const CUT = NEW_ACCOUNT_MUSE_LANDING_FROM.getTime();

async function guard(user: Record<string, unknown>) {
  requireViewer.mockResolvedValue(user);
  return getOnboardedUserOrRedirect().then(
    () => "PASS",
    (err: Error) => err.message,
  );
}

describe("getOnboardedUserOrRedirect", () => {
  beforeEach(() => {
    requireViewer.mockReset();
    requestPath.value = null;
  });

  it("carries the page into onboarding, so finishing the profile comes back to it", async () => {
    requestPath.value = "/messages/abc?_rsc=1";
    expect(await guard({ name: null, country: null, interests: [], createdAt: new Date(CUT + 1) })).toBe(
      "REDIRECT /onboarding?next=%2Fmessages%2Fabc",
    );
  });

  it("carries nothing from Home or an unsafe path, so the default landing (Muse for a new account) applies", async () => {
    for (const path of ["/home", "/home?onboarded=1", "//evil.example", "/onboarding"]) {
      requestPath.value = path;
      expect(await guard({ name: null, country: null, interests: [], createdAt: new Date(CUT + 1) })).toBe(
        "REDIRECT /onboarding",
      );
    }
  });

  it("sends a signed-out visitor to /sign-in with the page they wanted", async () => {
    requestPath.value = "/post/p1";
    requireViewer.mockImplementation(async () => {
      throw new AuthError("signed out");
    });
    expect(await getOnboardedUserOrRedirect().catch((err: Error) => err.message)).toBe(
      "REDIRECT /sign-in?next=%2Fpost%2Fp1",
    );
    requestPath.value = "/home";
    expect(await getOnboardedUserOrRedirect().catch((err: Error) => err.message)).toBe("REDIRECT /sign-in");
  });

  it("sends an incomplete profile to /onboarding, new account or not", async () => {
    for (const createdAt of [new Date(CUT + 1000), new Date(CUT - 1000)]) {
      expect(await guard({ name: null, country: null, interests: [], createdAt, onboardedAt: null })).toBe(
        "REDIRECT /onboarding",
      );
      expect(await guard({ name: "Ada", country: "Nigeria", interests: [], createdAt, onboardedAt: null })).toBe(
        "REDIRECT /onboarding",
      );
    }
  });

  it("lets a complete profile through", async () => {
    expect(await guard({ name: "Ada", country: "Nigeria", interests: ["Music"], createdAt: new Date(CUT + 1) })).toBe(
      "PASS",
    );
  });
});

describe("every landing still goes through the onboarding gate (source guards)", () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), "src", rel), "utf8");

  it("guards the pages sign-in and onboarding land on", () => {
    for (const page of ["app/home/page.tsx", "app/muse/page.tsx", "app/discover/page.tsx"]) {
      expect(read(page)).toMatch(/await getOnboardedUserOrRedirect\(\)/);
    }
  });

  it("lands every sign-in path on the return path or /home (which applies the gate), never straight on /muse", () => {
    const passwordAuth = read("app/actions/password-auth.ts");
    expect(passwordAuth).not.toMatch(/redirect\(["']\/muse/);
    expect(passwordAuth.match(/redirect\(\(await takeReturnPath\(\)\) \?\? DEFAULT_SIGNED_IN_LANDING\)/g)).toHaveLength(2);
    expect(read("app/sign-in/page.tsx")).toMatch(
      /signIn\("resend", \{ email, redirectTo: withReturnPath\("\/sign-in\/continue", next\) \}\)/,
    );
    expect(read("app/actions/apple-auth.ts")).toMatch(
      /signIn\("apple", \{ redirectTo: withReturnPath\("\/sign-in\/continue", next\) \}\)/,
    );
  });

  it("decides completeOnboarding's landing in one place", () => {
    const profile = read("app/actions/profile.ts");
    expect(profile).toMatch(/redirect\(postOnboardingDestination\(user, formData\.get\("next"\)\)\)/);
    expect(profile).not.toMatch(/redirect\("\/home\?onboarded=1"\)/);
  });
});
