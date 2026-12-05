import { describe, expect, it, vi } from "vitest";

// "Your photo" at join time: the photo read once from the device (IndexedDB, stubbed here) is carried into join() as
// its JPEG bytes; without one (none kept, not read yet) the join goes ahead without a background.

const PHOTO = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).buffer;
const kept = new Map<string, ArrayBuffer>([["u-photo", PHOTO]]);
const cleared: string[] = [];

vi.mock("@/lib/call-background-custom-store", () => ({
  loadCustomBackground: async (userId: string) => kept.get(userId) ?? null,
  saveCustomBackground: async () => true,
  deleteCustomBackground: async () => true,
  clearCallBackgroundFromDevice: async (userId: string) => {
    cleared.push(userId);
  },
}));

const {
  customBackgroundState,
  forgetCallBackgroundForUser,
  getCallBackgroundChoice,
  initialCallBackgroundSettings,
  loadCustomBackgroundOnce,
  setCallBackgroundChoice,
} = await import("@/lib/use-call-background");

const supported = { supportsVideoProcessing: true };

describe("your photo at join", () => {
  it("not read from the device yet: joins without it (the joined-meeting check puts it on)", () => {
    setCallBackgroundChoice("u-photo", "custom");
    expect(customBackgroundState("u-photo")).toBe("unknown");
    expect(initialCallBackgroundSettings("u-photo", supported, "prebuilt")).toBeUndefined();
  });

  it("once read, join() carries its bytes as config.source (a copy, never a URL)", async () => {
    await loadCustomBackgroundOnce("u-photo");
    expect(customBackgroundState("u-photo")).toBe("present");
    const settings = initialCallBackgroundSettings("u-photo", supported, "prebuilt");
    const source = (settings?.video?.processor as { type: string; config: { source: unknown } }).config.source;
    expect(settings?.video?.processor?.type).toBe("background-image");
    expect(source).toBeInstanceOf(ArrayBuffer);
    expect(source).not.toBe(PHOTO);
    expect(new Uint8Array(source as ArrayBuffer)).toEqual(new Uint8Array(PHOTO));
    // Never on a surface or browser that can't run it.
    expect(initialCallBackgroundSettings("u-photo", { supportsVideoProcessing: false }, "prebuilt")).toBeUndefined();
    expect(initialCallBackgroundSettings("u-photo", supported, "direct")).toBeUndefined();
  });

  it("chosen but no photo on this device (removed, cleared by the browser): None", async () => {
    setCallBackgroundChoice("u-nophoto", "custom");
    await loadCustomBackgroundOnce("u-nophoto");
    expect(customBackgroundState("u-nophoto")).toBe("absent");
    expect(initialCallBackgroundSettings("u-nophoto", supported, "prebuilt")).toBeUndefined();
  });

  it("reads the device once per user per page", async () => {
    const a = loadCustomBackgroundOnce("u-once");
    const b = loadCustomBackgroundOnce("u-once");
    expect(a).toBe(b);
    await a;
    expect(await loadCustomBackgroundOnce(null)).toBeNull();
  });

  it("sign-out forgets the choice and photo in this page and clears the device copy", async () => {
    setCallBackgroundChoice("u-photo", "custom");
    await loadCustomBackgroundOnce("u-photo");
    await forgetCallBackgroundForUser("u-photo");
    expect(cleared).toContain("u-photo");
    expect(customBackgroundState("u-photo")).toBe("unknown");
    // In this runtime there is no localStorage, so with the page's copy gone the choice reads as None.
    expect(getCallBackgroundChoice("u-photo")).toBe("none");
    await forgetCallBackgroundForUser(null);
    expect(cleared).not.toContain(null);
  });
});
