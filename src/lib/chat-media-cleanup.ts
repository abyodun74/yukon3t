import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import { captureError } from "@/lib/error-tracking";
import { deleteMediaIfUnreferenced } from "@/lib/media-cleanup";
import { isGiphyUrl } from "@/lib/giphy";
import {
  deleteChatObject,
  deletePrivateObject,
  isChatBucketConfigured,
  isStorageConfigured,
  isViewOnceConfigured,
  keyFromPublicUrl,
} from "@/lib/storage";

/**
 * Deleting a whole chat's files (CLAUDE.md "Private chat media", the group/conversation delete leak fix). Before
 * 2026-12-05 `deleteGroupChat`, `deleteConversation` and the last member leaving a group (`leaveGroup`) cascade-deleted
 * the rows and never the files, and those files have no UploadRecord left, so the upload sweep could never find them:
 * every photo, video and voice note of a deleted chat stayed in storage (public by URL) forever.
 *
 * The rule, in two steps around the database delete:
 *  1. collectConversationMedia, BEFORE the rows go: every file the chat's messages point at: public-bucket URLs
 *     (mediaUrl / mediaThumbnailUrl), private chat-bucket keys (mediaKey / mediaThumbnailKey, Phase 2+) and view-once
 *     objects (ViewOnceMedia.objectKey). Never a Giphy URL or any foreign URL, and never a `collab-material/` file
 *     (those are linked from message TEXT, not a media column, and can be pasted/forwarded as text anywhere).
 *  2. deleteCollectedChatMedia, AFTER the delete committed (best effort, never throws, never fails the user action):
 *     - public files only through deleteMediaIfUnreferenced: a file any remaining row still references (a Post, Muse,
 *       Story, Comment, ad, announcement, ambient moment, Circle cover, a MOV conversion in progress, or a message in
 *       ANOTHER chat: a forwarded or shared copy points at the same URL) is kept; if that reference check fails nothing
 *       is deleted; deleted files take their branded copy with them;
 *     - chat-bucket keys only through deleteChatMediaIfUnreferenced (the same rule by key: a forward copy elsewhere
 *       keeps the object);
 *     - view-once objects directly (each is its own `view-once-final/<conversationId>/...` key, never shared or
 *       forwarded); a failure is left to the bucket's required 15-day lifecycle rule.
 * Profile pictures are never touched (private avatar bucket, never in a message). Running it twice is harmless:
 * deleting a gone key succeeds, and a reference check after the delete sees the same state.
 */

export type CollectedChatMedia = { publicUrls: string[]; chatKeys: string[]; viewOnceKeys: string[] };

const EMPTY: CollectedChatMedia = { publicUrls: [], chatKeys: [], viewOnceKeys: [] };

// Text-linked Collab materials (src/lib/collab-material.ts): never deleted from here, whatever column they show up in.
const NEVER_DELETED_PREFIXES = ["collab-material/"];

/** Whether a message media URL is one of our own public-bucket files this cleanup may consider. */
export function isDeletableChatPublicUrl(url: string | null | undefined, keyOf: (url: string) => string | null): url is string {
  if (!url || isGiphyUrl(url)) return false;
  const key = keyOf(url);
  if (!key || key.includes("..") || key.startsWith("/")) return false;
  return !NEVER_DELETED_PREFIXES.some((p) => key.startsWith(p));
}

/** Every file the chat's messages point at. Call BEFORE deleting the conversation. Never throws (empty on error). */
export async function collectConversationMedia(conversationId: string): Promise<CollectedChatMedia> {
  try {
    const [messages, viewOnce] = await Promise.all([
      prisma.message.findMany({
        where: {
          conversationId,
          OR: [
            { mediaUrl: { not: null } },
            { mediaThumbnailUrl: { not: null } },
            { mediaKey: { not: null } },
            { mediaThumbnailKey: { not: null } },
          ],
        },
        select: { mediaUrl: true, mediaThumbnailUrl: true, mediaKey: true, mediaThumbnailKey: true },
      }),
      prisma.viewOnceMedia.findMany({ where: { message: { conversationId } }, select: { objectKey: true } }),
    ]);
    const keyOf = (url: string) => (isStorageConfigured() ? keyFromPublicUrl(url) : null);
    const publicUrls = new Set<string>();
    const chatKeys = new Set<string>();
    for (const m of messages) {
      for (const url of [m.mediaUrl, m.mediaThumbnailUrl]) if (isDeletableChatPublicUrl(url, keyOf)) publicUrls.add(url);
      for (const key of [m.mediaKey, m.mediaThumbnailKey]) if (key && !key.includes("..")) chatKeys.add(key);
    }
    return { publicUrls: [...publicUrls], chatKeys: [...chatKeys], viewOnceKeys: viewOnce.map((v) => v.objectKey) };
  } catch (err) {
    console.error("[chat-media-cleanup] could not collect a deleted chat's files; leaving them in place");
    void captureError(err, { where: "collectConversationMedia" });
    return EMPTY;
  }
}

/**
 * Deletes the chat-bucket objects behind `keys` that no Message still references (forward copies share a key). Fails
 * safe: if the reference check errors, nothing is deleted. A no-op while the chat bucket isn't configured.
 */
export async function deleteChatMediaIfUnreferenced(keys: readonly string[]): Promise<number> {
  const list = [...new Set(keys.filter(Boolean))];
  if (list.length === 0 || !isChatBucketConfigured()) return 0;
  let referenced: Set<string>;
  try {
    const rows = await prisma.message.findMany({
      where: { OR: [{ mediaKey: { in: list } }, { mediaThumbnailKey: { in: list } }] },
      select: { mediaKey: true, mediaThumbnailKey: true },
    });
    referenced = new Set(rows.flatMap((r) => [r.mediaKey, r.mediaThumbnailKey]).filter((k): k is string => Boolean(k)));
  } catch (err) {
    console.error("[chat-media-cleanup] chat key reference check failed; leaving files in place");
    void captureError(err, { where: "deleteChatMediaIfUnreferenced" });
    return 0;
  }
  let deleted = 0;
  for (const key of list) {
    if (referenced.has(key)) continue;
    if (await deleteChatObject(key)) deleted++;
  }
  return deleted;
}

const CHUNK = 200;

/** Deletes what collectConversationMedia found. Call AFTER the conversation delete committed. Never throws. */
export async function deleteCollectedChatMedia(collected: CollectedChatMedia): Promise<void> {
  try {
    for (let i = 0; i < collected.publicUrls.length; i += CHUNK) {
      await deleteMediaIfUnreferenced(collected.publicUrls.slice(i, i + CHUNK));
    }
  } catch (err) {
    console.error("[chat-media-cleanup] public files of a deleted chat were not all deleted");
    void captureError(err, { where: "deleteCollectedChatMedia:public" });
  }
  try {
    for (let i = 0; i < collected.chatKeys.length; i += CHUNK) {
      await deleteChatMediaIfUnreferenced(collected.chatKeys.slice(i, i + CHUNK));
    }
  } catch (err) {
    console.error("[chat-media-cleanup] private chat files of a deleted chat were not all deleted");
    void captureError(err, { where: "deleteCollectedChatMedia:chat" });
  }
  if (collected.viewOnceKeys.length > 0 && isViewOnceConfigured()) {
    let failed = 0;
    for (const key of collected.viewOnceKeys) {
      try {
        if (!(await deletePrivateObject(key))) failed++;
      } catch {
        failed++;
      }
    }
    // Left for the view-once bucket's 15-day lifecycle rule (required, see .env.example).
    if (failed > 0) console.error(`[chat-media-cleanup] ${failed} view-once file(s) of a deleted chat were not deleted`);
  }
}

/**
 * After a whole conversation was deleted: its files (collected BEFORE the delete) are removed once the response is
 * sent (Next's after()), best effort. Never fails the action that deleted the chat.
 */
export function cleanUpDeletedChatMedia(collected: CollectedChatMedia) {
  if (collected.publicUrls.length + collected.chatKeys.length + collected.viewOnceKeys.length === 0) return;
  after(() => deleteCollectedChatMedia(collected));
}

/**
 * Account deletion and the "last member leaves" rule (CLAUDE.md "Private chat media", deletion paths): deleting an
 * account removes its memberships by cascade, so a group whose ONLY member it was would stay behind with nobody in
 * it, its messages (other people's, sent before they left) and their files kept forever. leaveGroup deletes a group
 * its last member leaves; this does the same for an account deletion, in two steps:
 *  1. groupsOnlyMemberOf, BEFORE the account delete: plain groups (never a Collab's chat, which belongs to the collab)
 *     whose only member is this account;
 *  2. deleteGroupsLeftEmpty, AFTER it: each of those that now really has no member is deleted with its files
 *     (collectConversationMedia, then deleteCollectedChatMedia, by the same reference checks). Best effort, never throws.
 */
export async function groupsOnlyMemberOf(userId: string): Promise<string[]> {
  try {
    const rows = await prisma.conversation.findMany({
      where: {
        isGroup: true,
        collabBoardPost: { is: null },
        members: { some: { userId }, every: { userId } },
      },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  } catch (err) {
    console.error("[chat-media-cleanup] could not look up groups an account deletion leaves empty");
    void captureError(err, { where: "groupsOnlyMemberOf" });
    return [];
  }
}

export async function deleteGroupsLeftEmpty(conversationIds: readonly string[]): Promise<number> {
  let deleted = 0;
  for (const conversationId of conversationIds) {
    try {
      const still = await prisma.conversation.findFirst({
        where: { id: conversationId, isGroup: true, collabBoardPost: { is: null }, members: { none: {} } },
        select: { id: true },
      });
      if (!still) continue;
      const media = await collectConversationMedia(conversationId);
      const { count } = await prisma.conversation.deleteMany({
        where: { id: conversationId, members: { none: {} } },
      });
      if (count === 0) continue;
      deleted += 1;
      await deleteCollectedChatMedia(media);
    } catch (err) {
      console.error("[chat-media-cleanup] an emptied group was not deleted");
      void captureError(err, { where: "deleteGroupsLeftEmpty" });
    }
  }
  return deleted;
}
