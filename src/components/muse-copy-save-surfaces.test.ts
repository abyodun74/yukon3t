import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

// No in-app control saves the unbranded original of a Muse's video wherever a copy of it appears. The Save button and
// the native controls' download exist only where the server answered getOriginalVideoSave: true (fail closed).

const read = (file: string) => readFileSync(path.resolve(import.meta.dirname, file), "utf8");
const lightbox = read("lightbox.tsx");
const postCard = read("post-card.tsx");
const chat = read("chat-thread.tsx");
const museFeed = read("muse-feed.tsx");
const story = read("story-viewer.tsx");

describe("Save for a video's original file is server-decided", () => {
  it("the viewer shows Save for a video only when the server allowed it, and hides the controls' download otherwise", () => {
    expect(lightbox).toContain("useOriginalVideoSave(video && !videoMusic ? (videoSave ?? null) : null)");
    expect(lightbox).toContain("const saveOffered = video ? videoSaveAllowed : true;");
    expect(lightbox).toContain("!protect && saveOffered && !(video && videoMusic) && <SaveButton");
    expect(lightbox).toContain('controlsList={videoSaveAllowed ? undefined : "nodownload"}');
  });

  it("a post's video viewer asks about that post", () => {
    expect(postCard).toContain('videoSave={{ kind: "post", id: displayPost.id }}');
  });

  it("a chat video message's controls offer download only once allowed", () => {
    expect(chat).toContain('useOriginalVideoSave({ kind: "message", id: messageId })');
    expect(chat).toContain('controlsList={saveAllowed ? undefined : "nodownload"}');
    expect(chat).toContain("<ChatVideo");
    // The only <video> with native controls in the thread is ChatVideo's.
    expect(chat.match(/<video\b/g)?.length).toBe(1);
  });

  it("the Muse and Story players never offer the browser's own save", () => {
    for (const source of [museFeed, story]) {
      expect(source).toContain('controlsList="nodownload"');
      expect(source).toContain("onContextMenu={(e) => e.preventDefault()}");
    }
  });
});

describe("askOriginalVideoSave", () => {
  it("is false on a refusal or a failed request, true only on the server's yes", async () => {
    vi.resetModules();
    const getOriginalVideoSave = vi.fn();
    vi.doMock("@/app/actions/video-save", () => ({ getOriginalVideoSave }));
    const { askOriginalVideoSave } = await import("@/lib/use-original-video-save");
    getOriginalVideoSave.mockRejectedValueOnce(new Error("offline"));
    expect(await askOriginalVideoSave({ kind: "post", id: "cpost000000001" })).toBe(false);
    getOriginalVideoSave.mockResolvedValueOnce({ allowed: false });
    expect(await askOriginalVideoSave({ kind: "post", id: "cpost000000002" })).toBe(false);
    getOriginalVideoSave.mockResolvedValueOnce({ allowed: true });
    expect(await askOriginalVideoSave({ kind: "post", id: "cpost000000003" })).toBe(true);
    getOriginalVideoSave.mockResolvedValueOnce({});
    expect(await askOriginalVideoSave({ kind: "message", id: "cmessage000004" })).toBe(false);
  });
});
