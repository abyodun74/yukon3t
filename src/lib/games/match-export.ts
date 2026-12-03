import { prisma } from "@/lib/prisma";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { capList, namedPerson } from "@/lib/gift-export";
import type { HiddenState } from "@/lib/hidden-chats-rules";
import { publicMoveList } from "@/lib/games/word-tiles/rules";

// The "Games hub matches" part of "Export my data" (exportMyData, src/app/actions/profile.ts): the shared Four in a
// Row, Chess, Pool, Snooker and Word Tiles games this person invited someone to or was invited to (Games hub Phases 3-6,
// src/lib/games/matches.ts). Same
// conventions as the gifts, live-invite and story-like parts: exact selects, never a User row; the other player is
// named only by display name and username, and only while ACTIVE and not blocked either way / a hidden-chat peer
// ("not_shown" otherwise); a match with a hidden peer is left out entirely unless the PIN unlock is live (the caller
// passes an empty HiddenState then). The space is its kind and id only. Each match: which game, who invited whom, your
// side (the invitee has the first disc / White / the break; `yourColor` names it for Chess, `youBreak` for Pool and
// Snooker), the moves (Four in a Row: one column digit each; Chess: UCI moves such as "e2e4"; Pool and Snooker: shot
// tokens such as "a17950p62s0f-1" = angle in hundredths of a degree, strength, side and top/back spin, plus "x..y.."
// for where the cue ball was placed, in millimetres; Word Tiles: turn tokens such as "P77C78A" = tiles placed by row,
// column and letter, a lower-case letter for a blank, "X3" a swap of three tiles (WHICH tiles is never exported: the
// other player's would be their hidden rack), "-" a pass; all separated by spaces), how it ended and, from your side,
// this game's result. Word Tiles' server-only bag secret (GameMatch.secretSeed) is never selected.
// Nothing else exists to export: no totals, ratings or records are kept.

/** Most recent matches; a longer history is cut with `truncated: true`. */
export const GAME_MATCH_EXPORT_LIMIT = 500;

const personSelect = { select: { id: true, name: true, username: true, status: true } } as const;

export async function loadGameMatchExport(userId: string, hidden: HiddenState) {
  const blocked = await getBlockedEitherWayIds(userId);
  const withheld = new Set<string>([...blocked, ...hidden.peerIds]);
  const hiddenPeers = hidden.peerIds.length > 0 ? { notIn: hidden.peerIds } : undefined;
  const rows = await prisma.gameMatch.findMany({
    where: {
      OR: [
        { inviterId: userId, ...(hiddenPeers ? { inviteeId: hiddenPeers } : {}) },
        { inviteeId: userId, ...(hiddenPeers ? { inviterId: hiddenPeers } : {}) },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: GAME_MATCH_EXPORT_LIMIT + 1,
    select: {
      id: true,
      gameKey: true,
      spaceKind: true,
      circleId: true,
      collabId: true,
      inviterId: true,
      status: true,
      moves: true,
      winnerId: true,
      endReason: true,
      createdAt: true,
      respondedAt: true,
      finishedAt: true,
      inviter: personSelect,
      invitee: personSelect,
    },
  });
  return capList(
    rows.map((row) => {
      const youInvited = row.inviterId === userId;
      const other = youInvited ? row.invitee : row.inviter;
      return {
        id: row.id,
        game: row.gameKey,
        space: { kind: row.spaceKind, id: row.spaceKind === "CIRCLE" ? row.circleId : row.collabId },
        youInvited,
        otherPlayer: namedPerson(other, withheld),
        yourDisc: youInvited ? "second" : "first",
        yourColor: row.gameKey === "chess" ? (youInvited ? "black" : "white") : null,
        youBreak: row.gameKey === "pool" || row.gameKey === "snooker" ? !youInvited : null,
        youMoveFirst: row.gameKey === "wordTiles" ? !youInvited : null,
        status: row.status,
        moves: row.gameKey === "wordTiles" ? publicMoveList(row.moves) : row.moves,
        endReason: row.endReason,
        thisGame: row.status !== "FINISHED" ? null : row.winnerId === null ? "no_result_or_draw" : row.winnerId === userId ? "yours" : "theirs",
        invitedAt: row.createdAt,
        answeredAt: row.respondedAt,
        endedAt: row.finishedAt,
      };
    }),
    GAME_MATCH_EXPORT_LIMIT,
  );
}
