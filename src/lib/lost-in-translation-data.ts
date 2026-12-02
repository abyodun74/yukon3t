import { prisma } from "@/lib/prisma";
import { isBlockedEitherWay } from "@/lib/blocks";
import { isAccountVerified } from "@/lib/account-verification";
import type { Locale } from "@/lib/i18n/locales";
import {
  LIT_ROUNDS,
  litFacetFor,
  litPairKey,
  normalizeLitAnswer,
  type LitGameView,
  type LitStatus,
} from "@/lib/lost-in-translation";
import { LIT_CONCEPTS, type LitConceptKey } from "@/lib/lost-in-translation/concepts";
import { LIT_TEXT } from "@/lib/lost-in-translation/text";

// The server half of Lost in Translation (rules: src/lib/lost-in-translation.ts). The only importer of the concept
// modules: it checks answers and builds the one view a browser gets, the viewer's own clue facet in their own language.
// Called by actions/lost-in-translation.ts, the chat page (whether to offer the game) and blockUser (ending games).

const CONCEPT_KEYS = new Set<string>(LIT_CONCEPTS.map((c) => c.key));

function isConceptKey(key: string): key is LitConceptKey {
  return CONCEPT_KEYS.has(key);
}

/** The concept keys of one level, in catalogue order. */
export function litLevelConceptKeys(level: number): string[] {
  return LIT_CONCEPTS.filter((c) => c.level === level).map((c) => c.key);
}

// Every concept's accepted answers in every language, normalised once.
const ACCEPTED = new Map<string, Set<string>>(
  LIT_CONCEPTS.map((c) => [
    c.key,
    new Set(Object.values(LIT_TEXT).flatMap((text) => text[c.key].answers.map(normalizeLitAnswer))),
  ]),
);

/** Whether `raw` names `conceptKey` in any of the app's languages. */
export function isLitAnswerCorrect(conceptKey: string, raw: string): boolean {
  const answer = normalizeLitAnswer(raw);
  return answer.length > 0 && (ACCEPTED.get(conceptKey)?.has(answer) ?? false);
}

/** The word a solved concept is shown as, in the viewer's language. */
export function litWord(conceptKey: string, locale: Locale): string {
  return isConceptKey(conceptKey) ? LIT_TEXT[locale][conceptKey].answers[0] : "";
}

/**
 * Whether two people may play together: an accepted connection, no block either way, and the other person's account
 * ACTIVE, verified and not a guest preview. (The actor's own account is checked by requireVerifiedUser.)
 */
export async function litPairEligible(userId: string, otherId: string): Promise<boolean> {
  const [connection, blocked, other] = await Promise.all([
    prisma.connection.findFirst({
      where: {
        status: "ACCEPTED",
        OR: [
          { requesterId: userId, targetId: otherId },
          { requesterId: otherId, targetId: userId },
        ],
      },
      select: { id: true },
    }),
    isBlockedEitherWay(userId, otherId),
    prisma.user.findUnique({
      where: { id: otherId },
      select: { status: true, isGuestPreview: true, emailVerified: true, phoneVerifiedAt: true },
    }),
  ]);
  return (
    connection !== null &&
    !blocked &&
    other !== null &&
    other.status === "ACTIVE" &&
    !other.isGuestPreview &&
    isAccountVerified(other)
  );
}

/** The pair's open games end (status ENDED) when one of them blocks the other: blockUser runs this in its transaction. */
export function endLitGamesBetween(userId: string, otherId: string) {
  return prisma.lostInTranslationGame.updateMany({
    where: { status: "OPEN", pair: litPairKey(userId, otherId) },
    data: { status: "ENDED", openPairId: null, endedAt: new Date() },
  });
}

/** What the actions read of a game to check access and build its view. Never sent to a browser as it is. */
export const LIT_GAME_SELECT = {
  id: true,
  status: true,
  level: true,
  round: true,
  conceptKeys: true,
  pair: { select: { id: true, userAId: true, userBId: true, level: true } },
  message: {
    select: {
      conversationId: true,
      conversation: { select: { isGroup: true, members: { select: { userId: true, e2eeEnabledAt: true } } } },
    },
  },
} as const;

type LitGameRow = {
  id: string;
  status: LitStatus;
  level: number;
  round: number;
  conceptKeys: string[];
  pair: { id: string; userAId: string; userBId: string; level: number };
};

/** The concept being played in an open game's current round. */
export function litCurrentConcept(game: { round: number; conceptKeys: string[] }): string {
  return game.conceptKeys[game.round - 1] ?? "";
}

/**
 * The game as `userId` (one of the pair) sees it: in an open game only their own facet of the current concept, in
 * their language; the words of the rounds already found; never the other facet or an unsolved concept's answers.
 */
export function buildLitGameView(game: LitGameRow, userId: string, locale: Locale): LitGameView {
  const solvedCount = game.status === "COMPLETED" ? LIT_ROUNDS : game.round - 1;
  const current = litCurrentConcept(game);
  const clues =
    game.status === "OPEN" && isConceptKey(current)
      ? [...LIT_TEXT[locale][current][litFacetFor(game.pair.userAId === userId, game.round)]]
      : [];
  return {
    gameId: game.id,
    status: game.status,
    level: game.level,
    round: game.round,
    clues,
    solved: game.conceptKeys.slice(0, solvedCount).map((key) => litWord(key, locale)),
    pairLevel: game.pair.level,
  };
}
