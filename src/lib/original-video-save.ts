import { prisma } from "@/lib/prisma";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { musicReplacesVideoSound } from "@/lib/post-music";
import { isConversationLocked } from "@/lib/hidden-chats";
import { collabChatsHiddenFor } from "@/lib/collab-chat-visibility-server";
import { isMuseCopy } from "@/lib/video-file-rules";
import { loadFileSources } from "@/lib/video-file-rules-server";
import { videoSaveKey, type VideoSaveTarget } from "@/lib/original-video-save-shared";

/**
 * For each target, whether the viewer is offered the in-app Save (and the native video controls' own download) for
 * the ORIGINAL file of a post's or chat message's video: only a video they can see now that isn't a copy of a Muse's
 * video (video-file-rules.ts isMuseCopy: Home reshares, "Send to a friend", forwards, Story reposts, anything made from
 * them). A Muse leaves the app only as its branded copy (prepareMuseDownload). A fixed number of queries for any number
 * of targets. Fails closed: anything unseen, any bad target and any error is false.
 */
export async function originalVideoSaveAllowed(
  viewerId: string,
  targets: readonly VideoSaveTarget[],
): Promise<Map<string, boolean>> {
  const result = new Map(targets.map((t) => [videoSaveKey(t), false]));
  try {
    const postIds = targets.filter((t) => t.kind === "post").map((t) => t.id);
    const messageIds = targets.filter((t) => t.kind === "message").map((t) => t.id);
    const videos: { key: string; url: string; createdAt: Date }[] = [];

    if (postIds.length > 0) {
      const posts = await prisma.post.findMany({
        where: { AND: [{ id: { in: postIds } }, await getVisiblePostsWhere(viewerId)] },
        select: { id: true, mediaType: true, videoUrl: true, musicTrack: true, createdAt: true },
      });
      for (const p of posts) {
        // A video whose music replaces its sound already has no Save (the file has the original sound).
        if (p.mediaType !== "VIDEO" || !p.videoUrl || musicReplacesVideoSound(p)) continue;
        videos.push({ key: `post:${p.id}`, url: p.videoUrl, createdAt: p.createdAt });
      }
    }

    if (messageIds.length > 0) {
      const messages = await prisma.message.findMany({
        where: {
          id: { in: messageIds },
          deletedForEveryoneAt: null,
          NOT: { deletedForUserIds: { has: viewerId } },
          conversation: { members: { some: { userId: viewerId } } },
        },
        select: {
          id: true,
          conversationId: true,
          mediaType: true,
          mediaUrl: true,
          mediaStorage: true,
          mediaKey: true,
          viewOnce: true,
          createdAt: true,
        },
      });
      const conversationIds = [...new Set(messages.map((m) => m.conversationId))];
      // The collab-chat block before the hidden-chat lock, as every message read does.
      const hidden = await collabChatsHiddenFor(viewerId, conversationIds);
      const locked = new Set<string>();
      for (const id of conversationIds) {
        if (!hidden.has(id) && (await isConversationLocked(viewerId, id))) locked.add(id);
      }
      for (const m of messages) {
        if (m.mediaType !== "VIDEO" || m.viewOnce) continue;
        if (hidden.has(m.conversationId) || locked.has(m.conversationId)) continue;
        // A private chat-bucket video (CLAUDE.md "Private chat media") is always a chat-native upload, never a Muse copy.
        if (m.mediaStorage === "PRIVATE" && m.mediaKey) {
          result.set(`message:${m.id}`, true);
          continue;
        }
        if (!m.mediaUrl) continue;
        videos.push({ key: `message:${m.id}`, url: m.mediaUrl, createdAt: m.createdAt });
      }
    }

    if (videos.length === 0) return result;
    const sources = await loadFileSources(videos.map((v) => v.url));
    for (const v of videos) result.set(v.key, !isMuseCopy(sources.get(v.url) ?? [], v.createdAt));
    return result;
  } catch (err) {
    console.error("[video-save] check failed, offering no Save", err);
    return new Map(targets.map((t) => [videoSaveKey(t), false]));
  }
}
