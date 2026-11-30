import { prisma } from "@/lib/prisma";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { filterCircleContentViewers } from "@/lib/circle-permissions";
import { pushActivityNotification, pushActivityNotificationToMany } from "@/lib/notify-push";
import { notifyBadgeChange } from "@/lib/realtime-server";
import { captureError } from "@/lib/error-tracking";

/**
 * Telling a Circle's creator and co-admins that someone joined. Every path that makes someone a member goes through
 * notifyCircleJoined: joinCircle (a PUBLIC Circle, or accepting an invite), respondToCircleInvite, an approved join
 * request (respondToCircleJoinRequest) and inviteToCircle approving a pending request.
 *
 * Recipients are decided when the notice is sent: the creator and whoever is a co-admin (MODERATOR membership) right
 * now. Site admins get nothing just for being site admins. Left out: the joiner, the admin who approved the request
 * (they did it themselves), anyone blocked either way with the joiner, accounts that aren't ACTIVE and, for a PRIVATE
 * Circle, anyone who isn't a member. The inviter of an accepted invite gets CIRCLE_INVITE_ACCEPTED instead of
 * CIRCLE_JOINED. One notice per joiner, Circle and recipient per CIRCLE_JOIN_NOTICE_REPEAT_MS, so leaving and joining
 * again can't be used to spam the admins. Each notice is a bell row, a push and a badge refresh. Never throws: a join
 * has already happened when this runs, and a failed notice must not undo or fail it.
 */

/** The same person joining the same Circle again inside this window doesn't tell the same admin again. */
export const CIRCLE_JOIN_NOTICE_REPEAT_MS = 24 * 60 * 60 * 1000;

export const CIRCLE_JOIN_NOTICE_TYPES = ["CIRCLE_JOINED", "CIRCLE_INVITE_ACCEPTED"] as const;
export type CircleJoinNoticeType = (typeof CIRCLE_JOIN_NOTICE_TYPES)[number];

export type CircleJoinNotice = { recipientId: string; type: CircleJoinNoticeType };

/** Serializes the check-then-write of one joiner's notices for one Circle (pg_advisory_xact_lock). */
export function circleJoinNoticeLockKey(circleId: string, joinerId: string): string {
  return `circle-join-notice:${circleId}:${joinerId}`;
}

/**
 * Who hears about a join, and with which notice. Pure. `adminIds` are the creator and the current co-admins;
 * `eligibleIds` the people allowed to receive anything (ACTIVE and, for a PRIVATE Circle, still members);
 * `alreadyNotifiedIds` those told about this joiner and Circle inside the repeat window.
 */
export function planCircleJoinNotices(input: {
  adminIds: Iterable<string>;
  joinerId: string;
  inviterId?: string | null;
  approverId?: string | null;
  blockedIds: Iterable<string>;
  eligibleIds: Iterable<string>;
  alreadyNotifiedIds?: Iterable<string>;
}): CircleJoinNotice[] {
  const blocked = new Set(input.blockedIds);
  const eligible = new Set(input.eligibleIds);
  const already = new Set(input.alreadyNotifiedIds ?? []);
  const candidates = new Set(input.adminIds);
  if (input.inviterId) candidates.add(input.inviterId);
  const out: CircleJoinNotice[] = [];
  for (const id of candidates) {
    if (id === input.joinerId || id === input.approverId) continue;
    if (blocked.has(id) || !eligible.has(id) || already.has(id)) continue;
    out.push({ recipientId: id, type: id === input.inviterId ? "CIRCLE_INVITE_ACCEPTED" : "CIRCLE_JOINED" });
  }
  return out;
}

export async function notifyCircleJoined({
  circle,
  joiner,
  inviterId = null,
  approverId = null,
}: {
  circle: { id: string; slug: string; createdById: string };
  joiner: { id: string; name: string | null };
  /** The admin whose invite was accepted: told with CIRCLE_INVITE_ACCEPTED. */
  inviterId?: string | null;
  /** The admin who let them in by approving their request: told nothing. */
  approverId?: string | null;
}): Promise<void> {
  try {
    const moderators = await prisma.circleMembership.findMany({
      where: { circleId: circle.id, role: "MODERATOR" },
      select: { userId: true },
    });
    const adminIds = [circle.createdById, ...moderators.map((m) => m.userId)];
    const candidateIds = [...new Set([...adminIds, ...(inviterId ? [inviterId] : [])])].filter(
      (id) => id !== joiner.id && id !== approverId,
    );
    if (candidateIds.length === 0) return;

    const [blockedIds, activeUsers] = await Promise.all([
      getBlockedEitherWayIds(joiner.id),
      prisma.user.findMany({ where: { id: { in: candidateIds }, status: "ACTIVE" }, select: { id: true } }),
    ]);
    const eligibleIds = await filterCircleContentViewers(
      circle.id,
      activeUsers.map((u) => u.id),
    );
    const planned = planCircleJoinNotices({ adminIds, joinerId: joiner.id, inviterId, approverId, blockedIds, eligibleIds });
    if (planned.length === 0) return;

    // Checked and written under one lock per (Circle, joiner): two joins racing (a double tap, join-leave-join from
    // two tabs) can't both find no recent notice and both write one.
    const created = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${circleJoinNoticeLockKey(circle.id, joiner.id)}))`;
      const recent = await tx.notification.findMany({
        where: {
          actorId: joiner.id,
          circleId: circle.id,
          type: { in: [...CIRCLE_JOIN_NOTICE_TYPES] },
          recipientId: { in: planned.map((n) => n.recipientId) },
          createdAt: { gt: new Date(Date.now() - CIRCLE_JOIN_NOTICE_REPEAT_MS) },
        },
        select: { recipientId: true },
      });
      const fresh = planCircleJoinNotices({
        adminIds,
        joinerId: joiner.id,
        inviterId,
        approverId,
        blockedIds,
        eligibleIds,
        alreadyNotifiedIds: recent.map((r) => r.recipientId),
      });
      if (fresh.length > 0) {
        await tx.notification.createMany({
          data: fresh.map((n) => ({ recipientId: n.recipientId, actorId: joiner.id, type: n.type, circleId: circle.id })),
        });
      }
      return fresh;
    });
    if (created.length === 0) return;

    const url = `/circles/${circle.slug}`;
    const joinedIds = created.filter((n) => n.type === "CIRCLE_JOINED").map((n) => n.recipientId);
    const acceptedIds = created.filter((n) => n.type === "CIRCLE_INVITE_ACCEPTED").map((n) => n.recipientId);
    await Promise.all([
      joinedIds.length > 0 ? pushActivityNotificationToMany(joinedIds, "CIRCLE_JOINED", joiner.name, url) : null,
      ...acceptedIds.map((id) => pushActivityNotification(id, "CIRCLE_INVITE_ACCEPTED", joiner.name, url)),
      ...created.map((n) => notifyBadgeChange(n.recipientId)),
    ]);
  } catch (err) {
    console.error("[notifyCircleJoined] failed", err);
    await captureError(err, { where: "notifyCircleJoined", circleId: circle.id });
  }
}
