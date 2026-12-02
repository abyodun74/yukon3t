"use server";

import { requireVerifiedUser } from "@/lib/auth-guards";
import { prisma } from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSecretChat } from "@/lib/e2ee/secret-chat";
import { isMembershipLocked } from "@/lib/hidden-chats";
import { createNonE2eeMessage } from "@/lib/non-e2ee-message";
import { afterMessageSent } from "@/lib/after-message-sent";
import { isUniqueConstraintError } from "@/lib/prisma-errors";
import { publishEvent } from "@/lib/realtime-server";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { getDictionary, getLocale } from "@/lib/i18n/server";
import { litAnswerSchema, litGameIdSchema, litStartSchema } from "@/lib/validations";
import {
  LIT_ROUNDS,
  drawGameConcepts,
  litNextLevel,
  litPairKey,
  withFinished,
  type LitError,
  type LitGameView,
} from "@/lib/lost-in-translation";
import {
  LIT_GAME_SELECT,
  buildLitGameView,
  isLitAnswerCorrect,
  litCurrentConcept,
  litLevelConceptKeys,
  litPairEligible,
  litWord,
} from "@/lib/lost-in-translation-data";

// Lost in Translation (rules: src/lib/lost-in-translation.ts, concepts and views: src/lib/lost-in-translation-data.ts).
// Every action re-derives the player from the session (requireVerifiedUser: never a guest, never an inactive or
// unverified account), validates its input with Zod, then checks, in this order: the player is a member of the game's
// 1:1 chat (a group chat, or a chat they are not in, is "unavailable" / "not_found"), the chat isn't hidden behind
// their PIN right now (hidden_locked, like every chat action), isn't a secret chat (secret_chat: the server writes
// the card, and the game is not offered there), and the two are still an accepted connection, unblocked, with both
// accounts active and verified (unavailable; an open game between them is ended then). Nothing about who answered, or
// what, is stored or returned; the only notice is the card message itself, through the ordinary message path.

type Result<T = object> = ({ error: null } & T) | { error: LitError; gameId?: string };

/** The game, if `userId` is one of its pair and may still see it (see the header). */
async function gameAccess(userId: string, gameId: string) {
  const game = await prisma.lostInTranslationGame.findUnique({ where: { id: gameId }, select: LIT_GAME_SELECT });
  if (!game || (game.pair.userAId !== userId && game.pair.userBId !== userId)) return { error: "not_found" as const };
  const { conversationId, conversation } = game.message;
  const membership = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    select: { hiddenAt: true },
  });
  if (!membership || conversation.isGroup) return { error: "not_found" as const };
  if (await isMembershipLocked(membership, userId)) return { error: "hidden_locked" as const };
  if (isSecretChat(conversation)) return { error: "secret_chat" as const };
  const otherId = game.pair.userAId === userId ? game.pair.userBId : game.pair.userAId;
  if (!(await litPairEligible(userId, otherId))) {
    // A connection gone or a block since: the game can't go on, so it ends (blockUser already ends it on a block).
    await prisma.lostInTranslationGame.updateMany({
      where: { id: game.id, status: "OPEN" },
      data: { status: "ENDED", openPairId: null, endedAt: new Date() },
    });
    return { error: "unavailable" as const };
  }
  return { error: null, game, conversationId };
}

/** Tells both open chat threads to reload, so the card and an open game view follow the pair's progress. */
function signalChat(conversationId: string) {
  return publishEvent(REALTIME_CHANNELS.conversation(conversationId), "changed");
}

/**
 * Starts a game in a 1:1 chat: three concepts from the pair's level, offered through a card message in the chat. The
 * card is an ordinary message (createNonE2eeMessage, then afterMessageSent), which is how the partner hears of it; the
 * game row is created in the same insert. A pair with an open game gets that game back (already_open + its id).
 */
export async function startLostInTranslation(input: { conversationId: string }): Promise<Result<{ gameId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = litStartSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { conversationId } = parsed.data;
  if (!(await checkRateLimit("lostInTranslationManage", user.id))) return { error: "rate_limited" };

  const [membership, conversation] = await Promise.all([
    prisma.conversationMember.findUnique({
      where: { conversationId_userId: { conversationId, userId: user.id } },
      select: { hiddenAt: true },
    }),
    prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { isGroup: true, members: { select: { userId: true, e2eeEnabledAt: true } } },
    }),
  ]);
  // Never in a group chat (collab chats included): the game is for two.
  if (!membership || !conversation || conversation.isGroup) return { error: "unavailable" };
  if (await isMembershipLocked(membership, user.id)) return { error: "hidden_locked" };
  if (isSecretChat(conversation)) return { error: "secret_chat" };
  const other = conversation.members.find((m) => m.userId !== user.id);
  if (!other || !(await litPairEligible(user.id, other.userId))) return { error: "unavailable" };

  const pair = await findOrCreatePair(user.id, other.userId);
  const open = await prisma.lostInTranslationGame.findUnique({ where: { openPairId: pair.id }, select: { id: true } });
  if (open) return { error: "already_open", gameId: open.id };

  const drawn = drawGameConcepts(litLevelConceptKeys(pair.level), pair.finishedConceptKeys);
  const content = (await getDictionary()).lostInTranslation.cardMessage;
  let messageId: string;
  try {
    const sent = await createNonE2eeMessage({
      conversationId,
      senderId: user.id,
      content,
      mediaType: "NONE",
      moderationStatus: "PUBLISHED",
      lostInTranslationGame: {
        create: { pairId: pair.id, openPairId: pair.id, level: pair.level, conceptKeys: drawn.conceptKeys },
      },
    });
    if (sent.error) return { error: "secret_chat" };
    messageId = sent.id;
  } catch (err) {
    // The other player started one at the same moment: openPairId's unique index let exactly one through.
    if (!isUniqueConstraintError(err)) throw err;
    const raced = await prisma.lostInTranslationGame.findUnique({ where: { openPairId: pair.id }, select: { id: true } });
    if (raced) return { error: "already_open", gameId: raced.id };
    throw err;
  }

  // The level's pool started over: its finished concepts are forgotten (the new game's go back on as they're found).
  if (drawn.finishedKeys.length !== pair.finishedConceptKeys.length) {
    await prisma.lostInTranslationPair.update({ where: { id: pair.id }, data: { finishedConceptKeys: drawn.finishedKeys } });
  }
  await afterMessageSent({
    user: { id: user.id, name: user.name },
    conversationId,
    memberIds: conversation.members.map((m) => m.userId),
    secret: false,
    content,
    mediaType: "NONE",
  });
  const game = await prisma.lostInTranslationGame.findUniqueOrThrow({ where: { messageId }, select: { id: true } });
  return { error: null, gameId: game.id };
}

/** The pair's progress row, created on their first game (a concurrent first game creates it once). */
async function findOrCreatePair(userId: string, otherId: string) {
  const key = litPairKey(userId, otherId);
  const select = { id: true, level: true, finishedConceptKeys: true } as const;
  const existing = await prisma.lostInTranslationPair.findUnique({ where: { userAId_userBId: key }, select });
  if (existing) return existing;
  try {
    return await prisma.lostInTranslationPair.create({ data: key, select });
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
    return prisma.lostInTranslationPair.findUniqueOrThrow({ where: { userAId_userBId: key }, select });
  }
}

/** The game as the signed-in player sees it: their own clues, in their language. */
export async function getLostInTranslationGame(gameId: string): Promise<Result<{ view: LitGameView }>> {
  const user = await requireVerifiedUser();
  const id = litGameIdSchema.safeParse(gameId);
  if (!id.success) return { error: "invalid" };
  const access = await gameAccess(user.id, id.data);
  if (access.error) return { error: access.error };
  return { error: null, view: buildLitGameView(access.game, user.id, await getLocale()) };
}

/**
 * Checks one answer for the round the player's form was showing. A right one completes the round for both, guarded
 * on the round so two right answers at once advance it once (the second gets "stale" with the game as it now is). The
 * last round completes the game and moves the pair up a level.
 */
export async function submitLostInTranslationAnswer(input: {
  gameId: string;
  round: number;
  answer: string;
}): Promise<Result<{ outcome: "wrong" | "solved" | "completed"; word?: string; view: LitGameView }>> {
  const user = await requireVerifiedUser();
  const parsed = litAnswerSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { gameId, round, answer } = parsed.data;
  const access = await gameAccess(user.id, gameId);
  if (access.error) return { error: access.error };
  const { game, conversationId } = access;
  const locale = await getLocale();
  if (game.status !== "OPEN" || game.round !== round) return { error: "stale" };
  if (!(await checkRateLimit("lostInTranslationAttempt", `${user.id}:${gameId}:${round}`))) return { error: "rate_limited" };
  if (!(await checkRateLimit("lostInTranslationAttemptPair", game.pair.id))) return { error: "rate_limited" };

  const conceptKey = litCurrentConcept(game);
  if (!isLitAnswerCorrect(conceptKey, answer)) {
    return { error: null, outcome: "wrong", view: buildLitGameView(game, user.id, locale) };
  }

  const last = round === LIT_ROUNDS;
  const advanced = await prisma.$transaction(async (tx) => {
    const moved = await tx.lostInTranslationGame.updateMany({
      where: { id: game.id, status: "OPEN", round },
      data: last ? { status: "COMPLETED", openPairId: null, endedAt: new Date() } : { round: round + 1 },
    });
    if (moved.count === 0) return false;
    // Only the answer that moved the game on gets here, so the pair's progress is written once per round.
    const pair = await tx.lostInTranslationPair.findUniqueOrThrow({
      where: { id: game.pair.id },
      select: { level: true, finishedConceptKeys: true },
    });
    await tx.lostInTranslationPair.update({
      where: { id: game.pair.id },
      data: {
        finishedConceptKeys: withFinished(pair.finishedConceptKeys, conceptKey),
        ...(last && game.level === pair.level ? { level: litNextLevel(pair.level) } : {}),
      },
    });
    return true;
  });
  if (!advanced) return { error: "stale" };

  await signalChat(conversationId);
  const now = await prisma.lostInTranslationGame.findUniqueOrThrow({ where: { id: game.id }, select: LIT_GAME_SELECT });
  return {
    error: null,
    outcome: last ? "completed" : "solved",
    word: litWord(conceptKey, locale),
    view: buildLitGameView(now, user.id, locale),
  };
}

/** Ends an open game for both players (either may). The pair keeps its level and the concepts it has found. */
export async function endLostInTranslationGame(gameId: string): Promise<Result<{ view: LitGameView }>> {
  const user = await requireVerifiedUser();
  const id = litGameIdSchema.safeParse(gameId);
  if (!id.success) return { error: "invalid" };
  if (!(await checkRateLimit("lostInTranslationManage", user.id))) return { error: "rate_limited" };
  const access = await gameAccess(user.id, id.data);
  if (access.error) return { error: access.error };
  const ended = await prisma.lostInTranslationGame.updateMany({
    where: { id: access.game.id, status: "OPEN" },
    data: { status: "ENDED", openPairId: null, endedAt: new Date() },
  });
  if (ended.count > 0) await signalChat(access.conversationId);
  const now = await prisma.lostInTranslationGame.findUniqueOrThrow({ where: { id: access.game.id }, select: LIT_GAME_SELECT });
  return { error: null, view: buildLitGameView(now, user.id, await getLocale()) };
}
