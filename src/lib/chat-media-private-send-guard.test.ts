import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Source guards for Phases 2 and 3 of private chat media (CLAUDE.md "Private chat media"): new media goes to the
// private chat bucket as keys in secret chats (`secret`) or in every chat (`all`), decided by the server's switch.
// These fail if a send path is wired past that decision or a chat-bucket kind goes into a path that can't serve it.

const read = (p: string) => readFileSync(p, "utf8");
const thread = read("src/components/chat-thread.tsx");
const messages = read("src/app/actions/messages.ts");
const media = read("src/app/actions/media.ts");
const uploadClient = read("src/lib/upload-client.ts");

describe("composer", () => {
  it("picks the chat kinds only while privateMedia (the server's scope for this chat, or its later answer) holds", () => {
    expect(thread).toContain(": composerUsesPrivateMedia(privateMediaScope, secret.active);");
    expect(thread).toContain('privateMediaScope = "none",');
    for (const [priv, pub] of [
      ["chat-image", "message-image"],
      ["chat-video", "message-video"],
      ["chat-audio", "message-audio"],
    ]) {
      expect(thread).toMatch(new RegExp(`privateMedia \\? "${priv}" : "${pub}"|priv \\? "${priv}" : "${pub}"`));
    }
    // A video's frame follows its video's kind inside upload-client.ts (chat-video -> chat-thumb).
    expect(uploadClient).toContain('return videoKind === "chat-video" ? "chat-thumb" : "video-thumb";');
    expect(thread).toContain('await uploadVideoWithThumb(file, priv ? "chat-video" : "message-video");');
  });

  it("starts the attachment's upload when it is picked (never for view-once), with the same kinds", () => {
    expect(thread).toContain("useEagerUploads(eagerItems);");
    const memo = thread.slice(thread.indexOf("const eagerItems = useMemo("), thread.indexOf("useEagerUploads(eagerItems);"));
    expect(memo).toMatch(/viewOnceOn\s*\?\s*\[\]/);
    expect(memo).toContain('privateMedia ? ("chat-image" as const) : ("message-image" as const)');
    expect(memo).toContain('privateMedia ? ("chat-video" as const) : ("message-video" as const), withThumb: true');
  });

  it("a send takes the upload in the same tick, before the composer is cleared (or the upload would be discarded)", () => {
    const send = thread.slice(thread.indexOf("function handleSend(list?"), thread.indexOf("function pickImage("));
    const take = send.indexOf("uploadPendingMedia()");
    expect(take).toBeGreaterThan(0);
    expect(take).toBeLessThan(send.indexOf("setPendingVideo(null);"));
    expect(take).toBeLessThan(send.indexOf("startTransition("));
    expect(send).toContain("const media = await mediaUpload;");
    expect(send.match(/uploadPendingMedia\(/g)?.length).toBe(1);
  });

  it("sends keys as mediaKey / mediaThumbnailKey and URLs as before, in both the composer and the outbox", () => {
    expect(thread.match(/fd\.set\("mediaKey"/g)?.length).toBe(2);
    expect(thread.match(/fd\.set\("mediaThumbnailKey"/g)?.length).toBe(2);
    expect(thread.match(/fd\.set\("mediaUrl"/g)?.length).toBe(2);
  });

  it("both thread pages (messages, Collab) tell the composer the server's scope; nothing else decides it", () => {
    const scope = "privateMediaScope={chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured())}";
    expect(read("src/app/messages/[id]/page.tsx")).toContain(scope);
    expect(read("src/app/collab/[id]/page.tsx")).toContain(scope);
    expect(thread).not.toContain("privateMediaInSecretChats");
  });

  it("a refused media send's privateMedia answer is taken by both the composer and the outbox", () => {
    expect(thread.match(/notePrivateMediaHint\(result\)/g)?.length).toBe(2);
  });
});

describe("sendMessage", () => {
  it("writes the private columns in exactly one place, from a verified key", () => {
    expect(messages.match(/mediaStorage: "PRIVATE" as const/g)?.length).toBe(1);
    expect(messages).toContain("privateChatMediaRequired(secret)");
    expect(messages).toContain("checkPrivateChatUpload(");
    expect(messages).toContain("privateKeyShapeRefusal(");
  });

  it("sendToConversations (share-in, Send to friends) applies the same rule, for an ordinary chat", () => {
    const share = read("src/app/actions/share-to-chats.ts");
    expect(share.match(/mediaStorage: "PRIVATE" as const/g)?.length).toBe(1);
    expect(share).toContain("privateChatMediaRequired(false)");
    expect(share).toContain("privateKeyShapeRefusal(");
    expect(share.match(/checkPrivateChatUpload\(/g)?.length).toBe(2);
    expect(share).toContain("presignChatModerationUrl(privateKey)");
    // A Muse shared into a chat keeps pointing at the Muse's own public file (owner decision: no copy).
    expect(share).toContain('mediaStorage: "PUBLIC_REF",');
  });

  it("no other message writer writes PRIVATE; forward copies the source's own fields", () => {
    for (const f of ["src/lib/non-e2ee-message.ts", "src/lib/message-forward.ts", "src/app/actions/stories.ts"]) {
      expect(read(f)).not.toContain('"PRIVATE" as const');
    }
    const forward = read("src/lib/message-forward.ts");
    expect(forward).toContain("mediaKey: source.mediaType === \"NONE\" ? null : (source.mediaKey ?? null),");
    expect(forward).toContain("mediaStorage: source.mediaType === \"NONE\" ? null : (source.mediaStorage ?? null),");
  });
});

describe("upload actions", () => {
  it("record chat keys too (bucket chat, for the chat sweep), multipart included", () => {
    expect(media).toContain('await recordUploads([{ key: started.key, kind: "chat-video" }], user.id);');
    expect(read("src/lib/upload-records.ts")).toContain('bucket: CHAT_SWEEPABLE_KINDS.has(i.kind) ? "chat" : "public"');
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

describe("share-in (Send to friends) while private", () => {
  const gate = read("src/components/share-target-gate.tsx");
  it("uploads separately with the chat kinds and sends keys, never the public post upload", () => {
    expect(gate).toContain('uploadFileDirect(video, "chat-video")');
    expect(gate).toContain('uploadFileDirect(captured.frame, "chat-thumb")');
    expect(gate).toContain('uploadFileDirect(f, "chat-image")');
    expect(gate).toContain("chatMessagesForPrivateShare(uploaded.media, text)");
    expect(gate).toContain('fd.set("mediaKey", message.mediaKey)');
  });
  it("the layout passes the switch (all only: share-in never goes to a secret chat)", () => {
    expect(read("src/app/layout.tsx")).toContain('privateChatMedia={chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all"}');
  });
});

describe("MOV conversion and the chat sweep know private rows", () => {
  it("the converter registers private chat .mov sources only with the bucket", () => {
    expect(read("src/app/api/cron/convert-mov-videos/route.ts")).toContain(
      "isChatBucketConfigured() ? findPrivateChatMovSources(BATCH_SIZE * 4, givenUp) : Promise.resolve([])",
    );
  });
  it("the chat sweep is dry run unless its own switch is set", () => {
    expect(read("src/app/api/cron/sweep-abandoned-uploads/route.ts")).toContain('dryRun: process.env.UPLOAD_SWEEP_CHAT_DELETE !== "1"');
  });
  it("account deletion removes groups it leaves empty, with their files", () => {
    for (const f of ["src/app/actions/profile.ts", "src/app/actions/password-auth.ts"]) {
      const src = read(f);
      const before = src.indexOf("groupsOnlyMemberOf(user.id)");
      const del = src.indexOf("await prisma.user.delete({ where: { id: user.id } });", before);
      expect(before).toBeGreaterThan(0);
      expect(del).toBeGreaterThan(before);
      expect(src.indexOf("deleteGroupsLeftEmpty(emptiedGroups)", del)).toBeGreaterThan(del);
    }
  });
});

describe("public text claims private chat media only while it is true", () => {
  it("the privacy policy paragraph is gated on the switch being all with the bucket", () => {
    const privacy = read("src/app/legal/privacy/page.tsx");
    expect(privacy).toContain('const privateChatMedia = chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all";');
    const at = privacy.indexOf("<b>Photos, videos and voice notes in chats.</b>");
    expect(at).toBeGreaterThan(0);
    expect(privacy.slice(privacy.lastIndexOf("{privateChatMedia && (", at), at)).toContain("{privateChatMedia && (");
    // Honest about what isn't covered yet.
    expect(privacy).toContain("before this change are still stored as before");
    expect(privacy).toContain("are not end-to-end encrypted");
  });
});
