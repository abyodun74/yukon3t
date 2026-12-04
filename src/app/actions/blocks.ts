"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { innerCircleRowsBetween } from "@/lib/ambient-access";
import { endLitGamesBetween } from "@/lib/lost-in-translation-data";
import { endGameMatchesBetween, signalPlayers } from "@/lib/games/matches-data";
import { endGroupMatchesBetween, groupPeopleBetween } from "@/lib/games/group-matches-data";

/** Blocking is a one-click safety action — no separate connection-request step, unlike everything else that touches another account. */
export async function blockUser(targetId: string) {
  const user = await requireUser();
  if (targetId === user.id) {
    return { error: "invalid" as const };
  }

  const target = await prisma.user.findUnique({ where: { id: targetId } });
  if (!target) {
    return { error: "not_found" as const };
  }

  // Everyone in a Word Tiles group game the two share is told to refresh once it has ended (read before it ends).
  const groupPeople = await groupPeopleBetween(user.id, targetId).catch(() => [] as string[]);
  await prisma.$transaction([
    prisma.block.upsert({
      where: { blockerId_blockedId: { blockerId: user.id, blockedId: targetId } },
      create: { blockerId: user.id, blockedId: targetId },
      update: {},
    }),
    // Blocking severs any existing connection — otherwise the two would stay
    // "connected" (and able to call each other) while messaging is blocked.
    prisma.connection.deleteMany({
      where: {
        OR: [
          { requesterId: user.id, targetId },
          { requesterId: targetId, targetId: user.id },
        ],
      },
    }),
    // ...and takes each out of the other's inner circle (ambient moments), both directions.
    prisma.innerCircleMember.deleteMany({ where: innerCircleRowsBetween(user.id, targetId) }),
    // ...and ends any Lost in Translation game the two have open (their chat card then reads "ended").
    endLitGamesBetween(user.id, targetId),
    // ...and ends their open Games hub matches (an invite is cancelled, a game in progress ends with no result).
    ...endGameMatchesBetween(user.id, targetId),
    // ...and ends every open Word Tiles group game both are still in (for everyone, with no result).
    ...endGroupMatchesBetween(user.id, targetId),
  ]);
  // Both players' open hubs refetch (a thin signal; nothing about who blocked whom), and everyone in a group game that ended.
  await signalPlayers([user.id, targetId, ...groupPeople]);

  revalidatePath(`/u/${targetId}`);
  revalidatePath("/settings");
  revalidatePath("/connections");
  return { error: null };
}

export async function unblockUser(targetId: string) {
  const user = await requireUser();
  await prisma.block.deleteMany({ where: { blockerId: user.id, blockedId: targetId } });

  revalidatePath(`/u/${targetId}`);
  revalidatePath("/settings");
  return { error: null };
}

export async function listBlockedUsers() {
  const user = await requireUser();
  return prisma.block.findMany({
    where: { blockerId: user.id },
    orderBy: { createdAt: "desc" },
    include: { blocked: { select: { id: true, name: true, avatarUrl: true } } },
  });
}
