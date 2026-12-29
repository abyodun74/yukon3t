import { createElement } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { installMiniDom, uninstallMiniDom, type MiniDocument } from "@/lib/testing/mini-dom";
import { FCM_TOKEN_STORAGE_KEY } from "@/lib/fcm-token-storage";
import { VOIP_TOKEN_STORAGE_KEY } from "@/lib/voip-token-storage";

// The phone's push tokens must be registered again after a sign-out and a sign-in in the same app session. Sign-out
// deletes them on the server (lib/sign-out-client.ts) while this component stays mounted; it used to remember the FCM
// token as already registered, and the iOS call token is only handed over once per launch, so the phone got no
// notifications and never rang until the app was restarted.

const fake = vi.hoisted(() => ({
  platform: "ios",
  fcm: [] as string[],
  voip: [] as string[],
  signedIn: true,
  resume: null as null | (() => void),
  voipListener: null as null | ((e: { token: string }) => void),
  pendingVoip: "voip-1" as string | null,
}));
const handle = { remove: () => {} };

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => fake.platform },
}));
vi.mock("@capacitor-firebase/messaging", () => ({
  FirebaseMessaging: {
    checkPermissions: async () => ({ receive: "granted" }),
    getToken: async () => ({ token: "fcm-1" }),
    createChannel: async () => {},
    addListener: async () => handle,
  },
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: async (name: string, fn: () => void) => {
      if (name === "resume") fake.resume = fn;
      return handle;
    },
    getLaunchUrl: async () => undefined,
  },
}));
vi.mock("@/lib/native-callkit", () => ({
  NativeCallKit: {
    addListener: async (_name: string, fn: (e: { token: string }) => void) => {
      fake.voipListener = fn;
      return handle;
    },
    // Drains, like the native plugin: the token is handed over once.
    getPendingToken: async () => {
      const token = fake.pendingVoip;
      fake.pendingVoip = null;
      return { token };
    },
  },
}));
vi.mock("@/app/actions/fcm", () => ({
  registerFcmToken: async (token: string) => {
    if (!fake.signedIn) throw new Error("signed out");
    fake.fcm.push(token);
    return { error: null };
  },
}));
vi.mock("@/app/actions/voip", () => ({
  registerVoipToken: async (token: string) => {
    if (!fake.signedIn) throw new Error("signed out");
    fake.voip.push(token);
    return { error: null };
  },
}));
vi.mock("@/app/actions/push", () => ({ unsubscribeFromPush: async () => {} }));
vi.mock("@/app/actions/notifications", () => ({ markReadByTarget: async () => {} }));
vi.mock("next/navigation", () => {
  const router = { push: () => {}, replace: () => {}, refresh: () => {} };
  return { useRouter: () => router, usePathname: () => "/home" };
});
vi.mock("@/components/ui-text", () => ({
  useUiText: () => ({
    t: {
      birthdays: { quietChannelName: "q", quietChannelDescription: "q" },
      pushPrompt: { channelName: "a", channelDescription: "a" },
    },
  }),
}));
vi.mock("@/lib/native-app-info", () => ({ getNativeAppInfo: async () => null }));
vi.mock("@/lib/video-playback-guard", () => ({ installMediaGuard: () => {} }));
vi.mock("@/lib/stale-build-client", () => ({ reloadIfStale: async () => false }));
vi.mock("@/lib/nav-depth", () => ({}));

let doc: MiniDocument;

async function mountBridge(userId: string | null) {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { CapacitorBridge } = await import("@/components/capacitor-bridge");
  const host = doc.createElement("div");
  const root = createRoot(host as unknown as Element);
  // Two act scopes: React runs effects as the first one closes, and the second waits out what they started.
  const settle = async (fn: () => void) => {
    await act(async () => fn());
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 10));
    });
  };
  // Waits for the registrations themselves rather than a fixed time, which a busy machine overruns.
  const until = async (fcm: number, voip: number) => {
    await act(async () => {
      for (let i = 0; i < 500 && (fake.fcm.length < fcm || fake.voip.length < voip); i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
  };
  const render = (id: string | null) => settle(() => root.render(createElement(CapacitorBridge, { userId: id })));
  await render(userId);
  return { render, settle, until, unmount: () => settle(() => root.unmount()) };
}

/** What lib/sign-out-client.ts does on the device before the session ends. */
function clearTokensLikeSignOut() {
  localStorage.removeItem(FCM_TOKEN_STORAGE_KEY);
  localStorage.removeItem(VOIP_TOKEN_STORAGE_KEY);
}

beforeAll(async () => {
  // Loaded once up front so no test waits on a first import of a lazily loaded module.
  await Promise.all([import("@capacitor-firebase/messaging"), import("@capacitor/app"), import("@/lib/native-callkit")]);
});
beforeEach(() => {
  doc = installMiniDom();
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(fake, { fcm: [], voip: [], signedIn: true, resume: null, voipListener: null, pendingVoip: "voip-1" });
});
afterEach(() => uninstallMiniDom());

describe("phone push registration across sign-out and sign-in", () => {
  it("registers both tokens at launch, once each", async () => {
    const app = await mountBridge("u1");
    await app.until(1, 1);
    expect(fake.fcm).toEqual(["fcm-1"]);
    expect(fake.voip).toEqual(["voip-1"]);
    await app.unmount();
  });

  it("does not register the FCM token again on a resume with nothing changed", async () => {
    const app = await mountBridge("u1");
    await app.until(1, 1);
    await app.settle(() => fake.resume?.());
    expect(fake.fcm).toEqual(["fcm-1"]);
    await app.unmount();
  });

  it("registers both again when the same person signs out and back in", async () => {
    const app = await mountBridge("u1");
    await app.until(1, 1);
    clearTokensLikeSignOut();
    fake.signedIn = false;
    await app.render(null);
    fake.signedIn = true;
    await app.render("u1");
    await app.until(2, 2);
    expect(fake.fcm).toEqual(["fcm-1", "fcm-1"]);
    expect(fake.voip).toEqual(["voip-1", "voip-1"]);
    // Stored again, so the next sign-out can unregister this phone.
    expect(localStorage.getItem(FCM_TOKEN_STORAGE_KEY)).toBe("fcm-1");
    expect(localStorage.getItem(VOIP_TOKEN_STORAGE_KEY)).toBe("voip-1");
    await app.unmount();
  });

  it("registers the call token after sign-in when the app was launched signed out", async () => {
    fake.signedIn = false;
    const app = await mountBridge(null);
    expect(fake.voip).toEqual([]);
    fake.signedIn = true;
    await app.render("u1");
    await app.until(1, 1);
    expect(fake.voip).toEqual(["voip-1"]);
    expect(fake.fcm).toEqual(["fcm-1"]);
    await app.unmount();
  });

  it("moves both tokens to the other account on a switch", async () => {
    const app = await mountBridge("u1");
    await app.until(1, 1);
    await app.render("u2");
    await app.until(2, 2);
    expect(fake.fcm).toHaveLength(2);
    expect(fake.voip).toHaveLength(2);
    await app.unmount();
  });
});
