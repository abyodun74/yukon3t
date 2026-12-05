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
    // Asked only where the bubble offers downloads at all (chatMediaDownloadOffered: never view-once, secret chats...).
    expect(chat).toContain('useOriginalVideoSave(downloadOffered ? { kind: "message", id: messageId } : null)');
    expect(chat).toContain("const saveAllowed = downloadOffered && serverAllowed;");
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
  it("asks through one batched route request, never a Server Action (they run one at a time per page)", async () => {
    const hook = readFileSync(path.resolve(import.meta.dirname, "../lib/use-original-video-save.ts"), "utf8");
    expect(hook).not.toMatch(/@\/app\/actions/);
    expect(hook).toContain('fetch("/api/video-save"');

    const { askOriginalVideoSave, setVideoSaveFetcherForTests } = await import("@/lib/use-original-video-save");
    const fetcher = vi.fn(async (targets: { kind: string; id: string }[]) =>
      Object.fromEntries(targets.map((t) => [`${t.kind}:${t.id}`, t.id.endsWith("1")])),
    );
    setVideoSaveFetcherForTests(fetcher);
    // A chat with several video messages on screen: one request.
    const answers = await Promise.all([
      askOriginalVideoSave({ kind: "message", id: "cmessage000001" }),
      askOriginalVideoSave({ kind: "message", id: "cmessage000002" }),
      askOriginalVideoSave({ kind: "post", id: "cpost000000001" }),
    ]);
    expect(answers).toEqual([true, false, true]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    // A remembered yes isn't asked again.
    expect(await askOriginalVideoSave({ kind: "message", id: "cmessage000001" })).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Fail closed: a failed request or a missing key is no.
    setVideoSaveFetcherForTests(async () => {
      throw new Error("offline");
    });
    expect(await askOriginalVideoSave({ kind: "post", id: "cpost000000003" })).toBe(false);
    setVideoSaveFetcherForTests(async () => ({}));
    expect(await askOriginalVideoSave({ kind: "post", id: "cpost000000004" })).toBe(false);
    setVideoSaveFetcherForTests(null);
  });
});

describe("Muse share sheet: a refused file still shares the link", () => {
  it("treats the server's refusals as link-only, and only 'not now' answers as try again", () => {
    const sheet = read("muse-share-modal.tsx");
    expect(sheet).toContain(
      'return reason === "not_allowed" || reason === "audio" || reason === "embed" || reason === "not_found";',
    );
    expect(sheet).toContain('else if (!(branded.kind === "unavailable" && isFileRefusal(branded.reason))) {');
  });
});
