"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { circleQuestAnswerSchema, circleQuestStartSchema } from "@/lib/validations";
import { normalizeQuestAnswer, questHasEnoughMembers, type CircleQuestError } from "@/lib/circle-quest";
import {
  CIRCLE_QUEST,
  countActiveQuestMembers,
  isQuestAnswerCorrect,
  loadQuestProgress,
} from "@/lib/circle-quest-data";

// Cipher Quest (rules: src/lib/circle-quest.ts, reads: src/lib/circle-quest-data.ts). Every action re-derives the
// member from the session (requireVerifiedUser: never a guest, never an inactive account), then requires a membership
// in the Circle (a PRIVATE Circle's quest is its members' only, like everything in it; no site-admin shortcut), then
// validates. Answers are checked here only; nothing about who answered, or what, is stored or returned.

type Result<T = object> = ({ error: null } & T) | { error: CircleQuestError };

/** The viewer's membership in the Circle, with what the actions need of the Circle, or null when not a member. */
async function questMember(userId: string, circleId: string) {
  return prisma.circleMembership.findUnique({
    where: { userId_circleId: { userId, circleId } },
    select: { circle: { select: { slug: true } } },
  });
}

/** Starts the Circle's quest at level 1. Any member may, once the Circle has enough active members. */
export async function startCircleQuest(circleId: string): Promise<Result> {
  const user = await requireVerifiedUser();
  const parsed = circleQuestStartSchema.safeParse({ circleId });
  if (!parsed.success) return { error: "invalid" };
  const member = await questMember(user.id, parsed.data.circleId);
  if (!member) return { error: "unavailable" };
  if (!questHasEnoughMembers(await countActiveQuestMembers(parsed.data.circleId))) {
    return { error: "not_enough_members" };
  }
  if (!(await checkRateLimit("circleQuestStart", user.id))) return { error: "rate_limited" };
  // skipDuplicates: two members starting at once create one row, and a started quest is never reset.
  await prisma.circleQuestProgress.createMany({
    data: [{ circleId: parsed.data.circleId, questKey: CIRCLE_QUEST.key }],
    skipDuplicates: true,
  });
  revalidatePath(`/circles/${member.circle.slug}`);
  return { error: null };
}

/**
 * Checks one answer for the level the member's form was showing. A correct one moves the whole Circle on, guarded on
 * the level so two correct answers at once advance it once (the second gets "stale" and the page shows the next one).
 */
export async function submitCircleQuestAnswer(input: {
  circleId: string;
  level: number;
  answer: string;
}): Promise<Result<{ outcome: "wrong" | "solved" | "completed" }>> {
  const user = await requireVerifiedUser();
  const parsed = circleQuestAnswerSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { circleId, level } = parsed.data;
  const member = await questMember(user.id, circleId);
  if (!member) return { error: "unavailable" };
  const progress = await loadQuestProgress(circleId);
  if (!progress) return { error: "not_started" };
  if (progress.completedAt || progress.currentLevel !== level) return { error: "stale" };
  if (!questHasEnoughMembers(await countActiveQuestMembers(circleId))) return { error: "paused" };
  if (!(await checkRateLimit("circleQuestAttempt", `${user.id}:${circleId}:${level}`))) return { error: "rate_limited" };
  if (!(await checkRateLimit("circleQuestAttemptCircle", circleId))) return { error: "rate_limited" };

  if (!isQuestAnswerCorrect(level, normalizeQuestAnswer(parsed.data.answer))) return { error: null, outcome: "wrong" };

  const last = level === CIRCLE_QUEST.levels.length;
  const advanced = await prisma.circleQuestProgress.updateMany({
    where: { id: progress.id, currentLevel: level, completedAt: null },
    data: last ? { completedAt: new Date() } : { currentLevel: level + 1 },
  });
  revalidatePath(`/circles/${member.circle.slug}`);
  if (advanced.count === 0) return { error: "stale" };
  return { error: null, outcome: last ? "completed" : "solved" };
}
