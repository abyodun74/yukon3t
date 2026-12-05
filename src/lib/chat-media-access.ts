import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAccountVerified } from "@/lib/account-verification";
import { isMembershipLocked } from "@/lib/hidden-chats";
import { collabChatHiddenFor } from "@/lib/collab-chat-visibility-server";
import { isBlockedEitherWay } from "@/lib/blocks";
import { isSecretChat } from "@/lib/e2ee/secret-chat";
import { captureError } from "@/lib/error-tracking";
import { isChatBucketConfigured, presignChatGet, publicUrlForKey } from "@/lib/storage";
import type { ChatMediaRow, ChatMediaTarget } from "@/lib/chat-media-resolve";
import { chatMediaTargetFor } from "@/lib/chat-media-target";
import {
  chatMediaLinkPolicy,
  chatMediaSigningWindow,
  type ChatMediaLinkPolicy,
} from "@/lib/chat-media-links";

/**
 * Server half of private chat media (CLAUDE.md "Private chat media"): who may open a chat message's file, and the link
 * they get. Used by GET /api/chat-media/<id>/<variant> (images, frames) and POST /api/chat-media/resolve (video, voice
 * notes). The checks are the chat-media-download route's (prepareChatMediaDownload) minus the save-only rules (secret
 * chats and Muse copies may be VIEWED, just not saved):
 *
 *  1. a signed-in, ACTIVE, verified, non-guest member session (sessionInvalidatedAt honoured, like requireUser);
 *  2. the message exists and is not view-once (checked before anything about its media: view-once bytes are never
 *     reachable here; its row has no URL or key, and ViewOnceMedia is never read);
 *  3. the viewer is a CURRENT member (a sender who left loses access, owner decision D5), the chat isn't a Collab chat
 *     hidden from them by a block, and isn't hidden-and-locked for them;
 *  4. not deleted for everyone or for them, not REMOVED; FLAGGED only for its sender;
 *  5. 1:1: no block either way; group: no block between the viewer and the sender (owner decision D3: a block hides
 *     media going forward; text history is unchanged);
 *  EXCEPTION (owner decision D6): a site admin who is not a member may open the media of a message that has an OPEN or
 *  REVIEWING report, or is FLAGGED, and each such access writes a CHAT_MEDIA_ADMIN_VIEWED audit row (at most one per
 *  admin and message per hour). View-once, deleted for everyone and REMOVED stay refused for admins too.
 *
 * Every refusal is the same answer to the browser (404), so nothing reveals whether a message exists, who blocked whom
 * or that a chat is hidden. Refusal classes are counted and logged without ids (logRefusal).
 */

export type ChatMediaRefusal =
  | "not_found"
  | "view_once"
  | "not_member"
  | "collab_hidden"
  | "hidden_locked"
  | "deleted"
  | "removed"
  | "flagged"
  | "blocked"
  | "no_media";

export type ChatMediaViewer = { id: string; isAdmin: boolean };

export type AuthorizedChatMedia = {
  ok: true;
  row: ChatMediaRow & { id: string; senderId: string; conversationId: string };
  secret: boolean;
  via: "member" | "admin";
};

export type ChatMediaDecision = AuthorizedChatMedia | { ok: false; reason: ChatMediaRefusal };

const MESSAGE_SELECT = {
  id: true,
  conversationId: true,
  senderId: true,
  mediaType: true,
  mediaUrl: true,
  mediaThumbnailUrl: true,
  mediaStorage: true,
  mediaKey: true,
  mediaThumbnailKey: true,
  viewOnce: true,
  deletedForEveryoneAt: true,
  deletedForUserIds: true,
  moderationStatus: true,
} as const;

/**
 * The viewer behind this request: `unauthenticated` (no session, or one that is no longer valid: 401) or `refused`
 * (guest preview, unverified: 404, same as any refusal). One query, the same revocation rule as requireUser.
 */
export async function chatMediaViewer(): Promise<
  { ok: true; viewer: ChatMediaViewer } | { ok: false; status: 401 | 404 }
> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, status: 401 };
  if (session.user.isGuest) return { ok: false, status: 404 };
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      status: true,
      isAdmin: true,
      isGuestPreview: true,
      sessionInvalidatedAt: true,
      emailVerified: true,
      phoneVerifiedAt: true,
    },
  });
  if (!user || user.status !== "ACTIVE") return { ok: false, status: 401 };
  if (
    user.sessionInvalidatedAt &&
    (!session.issuedAt || session.issuedAt * 1000 < user.sessionInvalidatedAt.getTime())
  ) {
    return { ok: false, status: 401 };
  }
  if (user.isGuestPreview || !isAccountVerified(user)) return { ok: false, status: 404 };
  return { ok: true, viewer: { id: user.id, isAdmin: user.isAdmin } };
}

/** Whether an admin may open this message's media as moderation (open report, or held FLAGGED). */
async function adminModerationReason(message: { id: string; moderationStatus: string }): Promise<string | null> {
  if (message.moderationStatus === "FLAGGED") return "flagged";
  const report = await prisma.report.findFirst({
    where: { targetType: "MESSAGE", targetId: message.id, status: { in: ["OPEN", "REVIEWING"] } },
    select: { id: true },
  });
  return report ? `report:${report.id}` : null;
}

export const ADMIN_VIEW_AUDIT_DEDUPE_MS = 60 * 60 * 1000;

/** The audit row for an admin's moderation access; at most one per admin and message per hour. Never throws. */
export async function recordAdminChatMediaView(adminId: string, message: { id: string; senderId: string }, why: string) {
  try {
    const marker = `chat media of message ${message.id}`;
    const recent = await prisma.auditLog.findFirst({
      where: {
        performedBy: adminId,
        action: "CHAT_MEDIA_ADMIN_VIEWED",
        reason: { startsWith: marker },
        createdAt: { gte: new Date(Date.now() - ADMIN_VIEW_AUDIT_DEDUPE_MS) },
      },
      select: { id: true },
    });
    if (recent) return;
    await prisma.auditLog.create({
      data: {
        targetId: message.senderId,
        action: "CHAT_MEDIA_ADMIN_VIEWED",
        performedBy: adminId,
        reason: `${marker} opened by an admin who is not a member (${why})`,
      },
    });
  } catch (err) {
    console.error("[chat-media] could not record an admin's moderation access");
    void captureError(err, { where: "recordAdminChatMediaView" });
  }
}

/**
 * An authoriser for one request (one viewer). Conversation, membership and block lookups are memoised, so a resolve
 * batch of many messages from the same chat costs one of each.
 */
export function createChatMediaAuthorizer(viewer: ChatMediaViewer) {
  const memberships = new Map<string, Promise<{ hiddenAt: Date | null } | null>>();
  const conversations = new Map<
    string,
    Promise<{ isGroup: boolean; members: { userId: string; e2eeEnabledAt: Date | null }[] } | null>
  >();
  const blocks = new Map<string, Promise<boolean>>();
  const collabHidden = new Map<string, Promise<boolean>>();
  const locked = new Map<string, Promise<boolean>>();

  const memo = <T>(map: Map<string, Promise<T>>, key: string, load: () => Promise<T>) => {
    let hit = map.get(key);
    if (!hit) {
      hit = load();
      map.set(key, hit);
    }
    return hit;
  };
  const membershipOf = (conversationId: string) =>
    memo(memberships, conversationId, () =>
      prisma.conversationMember.findUnique({
        where: { conversationId_userId: { conversationId, userId: viewer.id } },
        select: { hiddenAt: true },
      }),
    );
  const conversationOf = (conversationId: string) =>
    memo(conversations, conversationId, () =>
      prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { isGroup: true, members: { select: { userId: true, e2eeEnabledAt: true } } },
      }),
    );
  const blockedWith = (otherId: string) => memo(blocks, otherId, () => isBlockedEitherWay(viewer.id, otherId));

  return async function authorize(messageId: string): Promise<ChatMediaDecision> {
    const message = await prisma.message.findUnique({ where: { id: messageId }, select: MESSAGE_SELECT });
    if (!message) return { ok: false, reason: "not_found" };
    // Before anything about the media or the chat: a view-once message is never served here.
    if (message.viewOnce) return { ok: false, reason: "view_once" };
    if (message.deletedForEveryoneAt) return { ok: false, reason: "deleted" };
    if (message.moderationStatus === "REMOVED") return { ok: false, reason: "removed" };

    const [membership, conversation] = await Promise.all([
      membershipOf(message.conversationId),
      conversationOf(message.conversationId),
    ]);
    if (!conversation) return { ok: false, reason: "not_found" };
    const secret = isSecretChat(conversation);
    const row = { ...message, mediaType: message.mediaType, mediaStorage: message.mediaStorage };

    if (!membership) {
      // Not a member (never was, left, removed). Only an admin acting on a report / a held message gets through.
      if (!viewer.isAdmin) return { ok: false, reason: "not_member" };
      const why = await adminModerationReason(message);
      if (!why) return { ok: false, reason: "not_member" };
      await recordAdminChatMediaView(viewer.id, message, why);
      return { ok: true, row, secret, via: "admin" };
    }

    if (await memo(collabHidden, message.conversationId, () => collabChatHiddenFor(viewer.id, message.conversationId))) {
      return { ok: false, reason: "collab_hidden" };
    }
    if (await memo(locked, message.conversationId, () => isMembershipLocked(membership, viewer.id))) {
      return { ok: false, reason: "hidden_locked" };
    }
    if (message.deletedForUserIds.includes(viewer.id)) return { ok: false, reason: "deleted" };
    if (message.moderationStatus !== "PUBLISHED" && message.senderId !== viewer.id) {
      return { ok: false, reason: "flagged" };
    }

    if (!conversation.isGroup) {
      const other = conversation.members.find((m) => m.userId !== viewer.id);
      if (other && (await blockedWith(other.userId))) return { ok: false, reason: "blocked" };
    } else if (message.senderId !== viewer.id && (await blockedWith(message.senderId))) {
      return { ok: false, reason: "blocked" };
    }
    return { ok: true, row, secret, via: "member" };
  };
}

export class ChatBucketNotConfiguredError extends Error {
  constructor() {
    super("not_configured");
  }
}

/**
 * The redirect for an `<img>` / `poster` load: the URL and how long the browser may reuse the redirect (the seconds
 * left in the signing window). Legacy public files redirect to their (still public, Phase 1) URL; private ones to a
 * presigned GET signed at the start of the window (chat-media-links.ts), so it is the same URL for the whole window.
 */
export async function chatMediaRedirect(
  target: Exclude<ChatMediaTarget, { kind: "none" }>,
  policy: ChatMediaLinkPolicy,
  nowMs = Date.now(),
): Promise<{ location: string; maxAgeSeconds: number }> {
  const { signingDate, remainingSeconds } = chatMediaSigningWindow(nowMs, policy.windowSeconds);
  if (target.kind === "chat") {
    if (!isChatBucketConfigured()) throw new ChatBucketNotConfiguredError();
    const location = await presignChatGet(target.key, {
      expiresIn: policy.imageSeconds,
      signingDate,
      cacheControl: `private, max-age=${remainingSeconds}`,
    });
    return { location, maxAgeSeconds: remainingSeconds };
  }
  if (target.kind === "public") return { location: publicUrlForKey(target.key), maxAgeSeconds: remainingSeconds };
  return { location: target.url, maxAgeSeconds: remainingSeconds };
}

/**
 * The link a `<video>` / `<audio>` element plays: a presigned GET valid `policy.streamSeconds` from the start of the
 * window for a private file (`expiresAt` tells the player when to re-mint), or the legacy public URL (no expiry).
 */
export async function chatMediaStreamLink(
  target: Exclude<ChatMediaTarget, { kind: "none" }>,
  policy: ChatMediaLinkPolicy,
  nowMs = Date.now(),
): Promise<{ url: string; expiresAt: number | null }> {
  if (target.kind === "chat") {
    if (!isChatBucketConfigured()) throw new ChatBucketNotConfiguredError();
    const { signingDate } = chatMediaSigningWindow(nowMs, policy.windowSeconds);
    const url = await presignChatGet(target.key, {
      expiresIn: policy.streamSeconds,
      signingDate,
      cacheControl: "private, no-store",
    });
    return { url, expiresAt: signingDate.getTime() + policy.streamSeconds * 1000 };
  }
  if (target.kind === "public") return { url: publicUrlForKey(target.key), expiresAt: null };
  return { url: target.url, expiresAt: null };
}

export { chatMediaLinkPolicy, chatMediaTargetFor };

// --- Monitoring: refusal classes counted per instance, logged at most every 10 minutes, never an id or a key. -------
const REFUSAL_LOG_INTERVAL_MS = 10 * 60 * 1000;
const refusalCounts = new Map<string, number>();
let lastRefusalLogAt = 0;

export function logRefusal(reason: ChatMediaRefusal | "rate_limited" | "unauthenticated" | "bad_path") {
  refusalCounts.set(reason, (refusalCounts.get(reason) ?? 0) + 1);
  const now = Date.now();
  if (now - lastRefusalLogAt < REFUSAL_LOG_INTERVAL_MS) return;
  lastRefusalLogAt = now;
  const summary = [...refusalCounts.entries()].map(([k, v]) => `${k}=${v}`).join(" ");
  refusalCounts.clear();
  console.info(`[chat-media] refusals since last report: ${summary}`);
}
