"use server";

import { z } from "zod";
import { requireVerifiedViewer } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { getVisiblePostsWhere } from "@/lib/post-visibility";
import { musicReplacesVideoSound } from "@/lib/post-music";
import { isConversationLocked } from "@/lib/hidden-chats";
import { collabChatHiddenFor } from "@/lib/collab-chat-visibility-server";
import { isMuseCopyVideo } from "@/lib/muse-copy";

const targetSchema = z.object({ kind: z.enum(["post", "message"]), id: z.string().cuid() });

export type VideoSaveTarget = z.infer<typeof targetSchema>;

/** The video `target` holds, and when it was made, if the viewer can see it now; null otherwise. */
async function visibleVideo(viewerId: string, target: VideoSaveTarget) {
  if (target.kind === "post") {
    const post = await prisma.post.findFirst({
      where: { id: target.id, ...(await getVisiblePostsWhere(viewerId)) },
      select: { mediaType: true, videoUrl: true, musicTrack: true, createdAt: true },
    });
    // A video whose music replaces its sound already has no Save (the file has the original sound).
    if (!post || post.mediaType !== "VIDEO" || !post.videoUrl || musicReplacesVideoSound(post)) return null;
    return { url: post.videoUrl, createdAt: post.createdAt };
  }

  const message = await prisma.message.findFirst({
    where: {
      id: target.id,
      deletedForEveryoneAt: null,
      NOT: { deletedForUserIds: { has: viewerId } },
      conversation: { members: { some: { userId: viewerId } } },
    },
    select: { conversationId: true, mediaType: true, mediaUrl: true, viewOnce: true, createdAt: true },
  });
  if (!message || message.mediaType !== "VIDEO" || !message.mediaUrl || message.viewOnce) return null;
  // The collab-chat block before the hidden-chat lock, as every message read does (collab-chat-visibility-exposure).
  if (await collabChatHiddenFor(viewerId, message.conversationId)) return null;
  if (await isConversationLocked(viewerId, message.conversationId)) return null;
  return { url: message.mediaUrl, createdAt: message.createdAt };
}

/**
 * Whether the viewer is offered the in-app Save (and the native video controls' own download) for the ORIGINAL file of
 * a post's or chat message's video. Never for a copy of a Muse's video (lib/muse-copy.ts: Home reshares, "Send to a
 * friend", Story reposts and anything made from them): a Muse leaves the app only as its branded copy, through the
 * Muse's own Download (prepareMuseDownload). Fails closed: content the viewer can't see, a bad id, or any error is
 * `{ allowed: false }`, and the client shows no Save without an explicit `true`.
 */
export async function getOriginalVideoSave(target: VideoSaveTarget): Promise<{ allowed: boolean }> {
  const viewer = await requireVerifiedViewer();
  const parsed = targetSchema.safeParse(target);
  if (!parsed.success) return { allowed: false };
  try {
    const video = await visibleVideo(viewer.id, parsed.data);
    if (!video) return { allowed: false };
    return { allowed: !(await isMuseCopyVideo(video.url, video.createdAt)) };
  } catch (err) {
    console.error("[getOriginalVideoSave] check failed, offering no Save", err);
    return { allowed: false };
  }
}
