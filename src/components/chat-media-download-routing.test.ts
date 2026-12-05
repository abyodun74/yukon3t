import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Source guards for the chat photo/video Download control: it is only ever drawn behind chatMediaDownloadOffered (and,
// for a video, the server's original-file answer), never in the view-once viewer, and its client sends a message id.
const src = (path: string) => readFileSync(join(process.cwd(), "src", path), "utf8");

describe("chat media download wiring", () => {
  const thread = src("components/chat-thread.tsx");

  it("draws every Download button behind the offered check", () => {
    const uses = [...thread.matchAll(/<ChatMediaDownloadButton[^>]*>/g)];
    expect(uses.length).toBe(3);
    expect(thread).toMatch(/downloadOffered && \(\s*<ChatMediaDownloadButton[^>]*kind="photo" variant="bubble"/);
    expect(thread).toMatch(/\{saveAllowed && \(\s*<ChatMediaDownloadButton[^>]*kind="video"/);
    expect(thread).toMatch(/const saveAllowed = downloadOffered && serverAllowed;/);
    expect(thread).toMatch(/downloadOffered\s*\?\s*<ChatMediaDownloadButton[^>]*variant="viewer"/);
    expect(thread).toMatch(/secret: secretActive \|\| Boolean\(message\.wasEncrypted\)/);
  });

  it("never offers a save of any kind in the view-once viewer", () => {
    const viewer = src("components/view-once-viewer.tsx");
    expect(viewer).not.toMatch(/ChatMediaDownloadButton|saveMediaToGallery|saveAttachmentToDevice|openAttachmentLink|shareNative|chat-media-download/);
  });

  it("asks the route with a message id only", () => {
    const client = src("lib/chat-media-download-client.ts");
    expect(client).toMatch(/JSON\.stringify\(\{ messageId \}\)/);
  });
});
