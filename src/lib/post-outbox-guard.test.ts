import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/media", () => ({ discardUploads: vi.fn(), requestPrivateAvatarUpload: vi.fn() }));
vi.mock("@/app/actions/view-once", () => ({ requestViewOnceUpload: vi.fn() }));

// Source guards for the offline outbox (Phase 2 posting reliability): no composer may block Share while offline, every
// one saves to the outbox instead, and the tray / offline screen stay wired in.

const read = (p: string) => readFileSync(path.join(process.cwd(), "src", p), "utf8");

describe("composers save to the outbox instead of blocking offline", () => {
  it("Story modal: offline queues, Share is not disabled by being offline", () => {
    const s = read("components/story-upload-modal.tsx");
    expect(s).toContain("sendLater");
    expect(s).toContain("isDeviceOffline");
    expect(s).toMatch(/anyUploading\s*=\s*!offline/);
    expect(s).toContain("storyEnqueueInput");
  });
  it("Muse, Collab and Post call isDeviceOffline() and sendLater", () => {
    for (const f of ["components/muse-composer.tsx", "components/collab-create-form.tsx", "components/post-composer.tsx", "components/share-target-gate.tsx"]) {
      const s = read(f);
      expect(s, f).toContain("isDeviceOffline()");
      expect(s, f).toContain("sendLater");
    }
  });
  it("the post composer checks offline before uploading", () => {
    const s = read("components/post-composer.tsx");
    expect(s.indexOf("if (isDeviceOffline()) return saveForLater()")).toBeGreaterThan(-1);
    expect(s.indexOf("if (isDeviceOffline()) return saveForLater()")).toBeLessThan(s.indexOf("await uploadAll("));
  });
  it("the share-in gate saves for story, muse, feed and circle", () => {
    const s = read("components/share-target-gate.tsx");
    for (const t of ["story", "muse", "feed", "circle"]) expect(s.includes(`saveShareForLater("${t}"`) || s.includes(`"${t}"`) && /finishSavedForLater\([^)]*"/.test(s), t).toBe(true);
  });
});

describe("outbox wiring", () => {
  it("the tray is mounted for members in the root layout", () => {
    expect(read("app/layout.tsx")).toMatch(/member && <PostOutboxTray userId=\{member\.id\}/);
  });
  it("the tray says why a stale-build item keeps waiting", () => {
    expect(read("components/post-outbox-tray.tsx")).toMatch(/stale_deployment/);
  });

  it("the tray is a polite live region and holds stale-build reloads", () => {
    const s = read("components/post-outbox-tray.tsx");
    expect(s).toContain('aria-live="polite"');
    expect(s).toContain('useReloadHold("work"');
    expect(s).toContain('useReloadHold("media"');
  });
  it("the Home error boundary has a calm offline view that does not hide online errors", () => {
    const s = read("app/error.tsx");
    expect(s).toContain("useNetworkQuality");
    expect(s).toContain("offlineTitle");
    expect(s).toContain('role="status"');
  });
  it("the engine wakes on online, visibility and app resume", () => {
    const s = read("lib/post-outbox-client.ts");
    expect(s).toContain('"online"');
    expect(s).toContain('"visibilitychange"');
    expect(s).toContain('"resume"');
  });
  it("no sleeping on wasm-unsafe-eval or new schema: the outbox is client-only", () => {
    for (const f of ["lib/post-outbox.ts", "lib/post-outbox-idb.ts", "lib/post-outbox-client.ts"]) {
      expect(read(f), f).not.toMatch(/wasm-unsafe-eval|@\/lib\/prisma/);
    }
  });
});

describe("share-in: a copy saved after a sent try keeps that try's key (no double post)", () => {
  const gate = read("components/share-target-gate.tsx");
  it("feed and circle: the form data and the saved copy use the same attemptKey", () => {
    expect(gate).toContain("postFormData(media, attemptKey)");
    expect(gate).toContain('saveShareForLater("feed", undefined, attemptKey)');
    expect(gate).toContain('finishSavedForLater(circleDestination, "circle", circlePlace, attemptKey)');
    // the key is made once per attempt, before anything is sent
    expect(gate.indexOf("const attemptKey = newRequestId()")).toBeGreaterThan(-1);
  });
  it("story and muse: the saved copy uses the key the try sent", () => {
    expect(gate).toContain('fd.set("clientRequestId", storyKey)');
    expect(gate).toContain('finishSavedForLater("/home", "story", undefined, storyKey)');
    expect(gate).toContain('fd.set("clientRequestId", museKey)');
    expect(gate).toContain('finishSavedForLater("/muse", "muse", undefined, museKey)');
  });
  it("saveShareForLater takes the key and never invents one for a sent try", () => {
    expect(gate).toMatch(/attemptKey\?: string/);
    expect(gate).toContain("attemptKey ?? newRequestId()");
  });
  it("each failure has its own sentence (not always 'too many posts waiting')", () => {
    expect(gate).toContain("outboxText.outbox.signedOut");
    expect(gate).toContain("outboxText.outbox.errors.file_unreadable");
    expect(gate).not.toMatch(/setErrorText\(outboxText\.outbox\.limit\)/);
  });
});

describe("the key an item is saved with is the key it is sent with (behaviour)", () => {
  it("story, muse and post builders keep the given clientRequestId", async () => {
    const { storyEnqueueInput, museEnqueueInput, postEnqueueInput } = await import("@/lib/post-outbox-enqueue");
    const f = new File(["x"], "a.jpg", { type: "image/jpeg" });
    expect(storyEnqueueInput({ file: f, mediaType: "IMAGE", caption: "", clientRequestId: "K1" }).clientRequestId).toBe("K1");
    expect(museEnqueueInput({ video: new File(["v"], "v.mp4", { type: "video/mp4" }), caption: "", durationSeconds: 3, clientRequestId: "K2" }).clientRequestId).toBe("K2");
    expect(
      postEnqueueInput({
        entries: [["content", "x"]], mediaType: "NONE", images: [], urlImages: [], video: null, videoDurationSeconds: null,
        nativeVideo: null, gifUrl: null, embedUrl: null, label: "x", destination: "circle", clientRequestId: "K3",
      }).clientRequestId,
    ).toBe("K3");
  });
});

describe("storage persistence wiring", () => {
  it("the browser glue feature-detects navigator.storage and never throws", () => {
    const s = read("lib/post-outbox-client.ts");
    expect(s).toContain("navigator.storage?.estimate");
    expect(s).toContain("storage?.persist");
    expect(s).toMatch(/requestPersist: async \(\) => \{\s*try/);
  });
});
