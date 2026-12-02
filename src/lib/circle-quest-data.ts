import { prisma } from "@/lib/prisma";
import type { Locale } from "@/lib/i18n/locales";
import {
  questHasEnoughMembers,
  questShardIndex,
  type CircleQuestSolvedLevel,
  type CircleQuestView,
} from "@/lib/circle-quest";
import { LIGHTHOUSE_LEDGER } from "@/lib/circle-quest/lighthouse-ledger";
import { LEDGER_TEXT, renderLedgerLine } from "@/lib/circle-quest/text";

// The server half of Cipher Quest (rules: src/lib/circle-quest.ts). Reads the Circle's shared progress and the
// viewer's place among its members, and builds the only view a browser gets: the current level's story and the one
// shard the viewer holds. Only the Circle page and actions/circle-quest.ts call this, for a viewer already known to be
// a member.

/** The one quest there is so far. */
export const CIRCLE_QUEST = LIGHTHOUSE_LEDGER;

/** Members who count for a quest: accounts still ACTIVE (a suspended or deactivated member holds no shard). */
const activeMember = { user: { status: "ACTIVE" } } as const;

/** How many active members the Circle has. */
export function countActiveQuestMembers(circleId: string): Promise<number> {
  return prisma.circleMembership.count({ where: { circleId, ...activeMember } });
}

/**
 * The viewer's rank among the Circle's active members: how many joined before them (ties broken by user id). Their
 * shard is questShardIndex of it.
 */
function questRank(circleId: string, member: { userId: string; joinedAt: Date }): Promise<number> {
  return prisma.circleMembership.count({
    where: {
      circleId,
      ...activeMember,
      OR: [
        { joinedAt: { lt: member.joinedAt } },
        { joinedAt: member.joinedAt, userId: { lt: member.userId } },
      ],
    },
  });
}

/** The Circle's progress row for the quest, or null before anyone started it. */
export function loadQuestProgress(circleId: string) {
  return prisma.circleQuestProgress.findUnique({
    where: { circleId_questKey: { circleId, questKey: CIRCLE_QUEST.key } },
    select: { id: true, currentLevel: true, completedAt: true },
  });
}

/** Whether `answer` (already normalised) solves level `level` (1-based). */
export function isQuestAnswerCorrect(level: number, answer: string): boolean {
  const target = CIRCLE_QUEST.levels[level - 1];
  return !!target && answer.length > 0 && answer === target.answer;
}

/**
 * The quest as one member sees it. `member` is the viewer's own membership row (the caller has checked it exists).
 */
export async function loadCircleQuestView(
  circleId: string,
  member: { userId: string; joinedAt: Date },
  locale: Locale,
): Promise<CircleQuestView> {
  const text = LEDGER_TEXT[locale];
  const levelCount = CIRCLE_QUEST.levels.length;
  const [progress, activeMembers] = await Promise.all([loadQuestProgress(circleId), countActiveQuestMembers(circleId)]);
  const enough = questHasEnoughMembers(activeMembers);
  const solvedUpTo = (count: number): CircleQuestSolvedLevel[] =>
    CIRCLE_QUEST.levels
      .slice(0, count)
      .map((level, i) => ({ level: i + 1, title: text.levels[i].title, answer: level.answer }));

  if (!progress) {
    return { state: "not_started", questTitle: text.title, levelCount, activeMembers, canStart: enough };
  }
  if (progress.completedAt) {
    return { state: "complete", questTitle: text.title, levelCount, solved: solvedUpTo(levelCount) };
  }
  const level = progress.currentLevel;
  if (!enough) {
    return { state: "paused", questTitle: text.title, level, levelCount, activeMembers };
  }
  const shardIndex = questShardIndex(await questRank(circleId, member));
  return {
    state: "active",
    questTitle: text.title,
    level,
    levelCount,
    levelTitle: text.levels[level - 1].title,
    story: text.levels[level - 1].story,
    shardNumber: shardIndex + 1,
    shard: CIRCLE_QUEST.levels[level - 1].shards[shardIndex].map((line) => ({
      text: renderLedgerLine(text, line),
      grid: line.line === "l5Row",
    })),
    solved: solvedUpTo(level - 1),
  };
}
