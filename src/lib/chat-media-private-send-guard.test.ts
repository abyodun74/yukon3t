import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source guards for Phase 2 of private chat media (CLAUDE.md "Private chat media"): new media in secret chats goes to
// the private chat bucket as keys. These fail if a later change widens that by accident (Phase 3 is not built) or
// wires a chat-bucket kind into a path that can't serve it.

const read = (p: string) => readFileSync(p, "utf8");
const thread = read("src/components/chat-thread.tsx");
const messages = read("src/app/actions/messages.ts");
const media = read("src/app/actions/media.ts");
const uploadClient = read("src/lib/upload-client.ts");

describe("composer", () => {
  it("picks the chat kinds only while privateMedia (a secret chat the server's switch covers) holds", () => {
    expect(thread).toMatch(/const privateMedia = privateMediaInSecretChats && secret\.active;/);
    for (const [priv, pub] of [
      ["chat-image", "message-image"],
      ["chat-video", "message-video"],
      ["chat-audio", "message-audio"],
      ["chat-thumb", "video-thumb"],
    ]) {
      expect(thread).toMatch(new RegExp(`privateMedia \\? "${priv}" : "${pub}"|priv \\? "${priv}" : "${pub}"`));
    }
  });

  it("sends keys as mediaKey / mediaThumbnailKey and URLs as before, in both the composer and the outbox", () => {
    expect(thread.match(/fd\.set\("mediaKey"/g)?.length).toBe(2);
    expect(thread.match(/fd\.set\("mediaThumbnailKey"/g)?.length).toBe(2);
    expect(thread.match(/fd\.set\("mediaUrl"/g)?.length).toBe(2);
  });

  it("the page tells the composer whether private media is on, from the server's switch, 1:1 only", () => {
    const page = read("src/app/messages/[id]/page.tsx");
    expect(page).toContain("privateMediaInSecretChats={!conversation.isGroup && newChatMediaGoesPrivate(chatMediaPrivateMode(), { secret: true }, isChatBucketConfigured())}");
    // A Collab / group chat can never be secret, so it never passes the prop.
    expect(read("src/app/collab/[id]/page.tsx")).not.toContain("privateMediaInSecretChats");
  });
});

describe("sendMessage", () => {
  it("writes the private columns in exactly one place, from a verified key", () => {
    expect(messages.match(/mediaStorage: "PRIVATE" as const/g)?.length).toBe(1);
    expect(messages).toContain("privateChatMediaRequired(secret)");
    expect(messages).toContain("checkPrivateChatUpload(");
  });

  it("every other message writer still leaves mediaStorage alone", () => {
    for (const f of ["src/app/actions/share-to-chats.ts", "src/lib/non-e2ee-message.ts", "src/lib/message-forward.ts"]) {
      expect(read(f)).not.toContain('"PRIVATE" as const');
    }
  });
});

describe("upload actions", () => {
  it("never record a chat key for the public-bucket sweep", () => {
    expect(media).toContain("!isChatUploadKind(parsed.data[i].kind)");
  });

  it("the chat kinds are gated by the switch and the bucket", () => {
    expect(media).toMatch(/function chatUploadsAllowed\(\) \{\s*return chatMediaPrivateMode\(\) !== "off" && isChatBucketConfigured\(\);/);
  });
});

describe("client upload module", () => {
  it("resizes a chat photo like a public one and treats chat-video as a video (multipart, retries)", () => {
    expect(uploadClient).toMatch(/RESIZABLE_KINDS: UploadKind\[\] = \[[^\]]*"chat-image"/);
    expect(uploadClient).toMatch(/const VIDEO_KINDS[\s\S]*?"chat-video",/);
  });

  it("does not require a public URL from a chat-kind presign", () => {
    expect(uploadClient).toContain("(!privateKind && !result.publicUrl)");
  });
});

describe("deletion paths remove private files", () => {
  it("account deletion, report removal, delete for everyone and chat deletion all go through the key reference check", () => {
    expect(read("src/lib/account-media.ts")).toContain("deleteChatMediaIfUnreferenced(");
    expect(read("src/lib/content-moderation.ts")).toContain("deleteChatMediaIfUnreferenced(");
    expect(messages).toContain("await deleteChatMediaIfUnreferenced([message.mediaKey, message.mediaThumbnailKey]");
    expect(read("src/lib/chat-media-cleanup.ts")).toContain("deleteChatMediaIfUnreferenced(collected.chatKeys");
  });
});

describe("forwarding from a secret chat stays refused", () => {
  it("forwardable destinations/sources exclude a secret chat", () => {
    expect(read("src/lib/message-forward.ts")).toContain('if (isSecretChat(row)) return "unavailable";');
  });
});
