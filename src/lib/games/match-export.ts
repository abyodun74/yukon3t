import { prisma } from "@/lib/prisma";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { capList, namedPerson } from "@/lib/gift-export";
import type { HiddenState } from "@/lib/hidden-chats-rules";
import { publicMoveList } from "@/lib/games/word-tiles/rules";
import { publicGroupMoveList } from "@/lib/games/word-tiles/group-match";
import { firstMoverOf } from "@/lib/games/matches";
import { bowlingFormatOf } from "@/lib/games/bowling/format";

// The "Games hub matches" part of "Export my data" (exportMyData, src/app/actions/profile.ts): the shared Four in a
// Row, Chess, Pool, Snooker, Word Tiles, Tic-Tac-Toe and Bowling games this person invited someone to or was invited
// to (Games hub Phases 3-6 and later, src/lib/games/matches.ts). Same
// conventions as the gifts, live-invite and story-like parts: exact selects, never a User row; the other player is
// named only by display name and username, and only while ACTIVE and not blocked either way / a hidden-chat peer
// ("not_shown" otherwise); a match with a hidden peer is left out entirely unless the PIN unlock is live (the caller
// passes an empty HiddenState then). The space is its kind and id only (a game between two connections, Games hub
// Phase C: kind CONNECTION, id null). Each match: which game, who invited whom, your
// side (the first mover, GameMatch.firstMoverId or the invitee when it is null, has the first disc / White / the break;
// `yourColor` names it for Chess, `youBreak` for Pool and Snooker, `yourMark` X or O for Tic-Tac-Toe, `youBowlFirst`
// for Bowling), the moves (Four in a Row: one column digit each; Tic-Tac-Toe: one letter
// per square, a = the top left, along each row, on the board of its `level` (beginner 3 x 3, intermediate 4 x 4,
// expert 5 x 5; a null level is the 5 x 5 board); Chess: UCI moves such as "e2e4"; Pool and Snooker: shot
// tokens such as "a17950p62s0f-1" = angle in hundredths of a degree, strength, side and top/back spin, plus "x..y.."
// for where the cue ball was placed, in millimetres; Word Tiles: turn tokens such as "P77C78A" = tiles placed by row,
// column and letter, a lower-case letter for a blank, "X3" a swap of three tiles (WHICH tiles is never exported: the
// other player's would be their hidden rack), "-" a pass; Bowling: the throws AS AIMED, such as "x-120a150p72h-2" =
// release position in mm from the lane's centre, angle in hundredths of a degree, power 1-100 and curve -3..3, by
// both players in turn order (each bowls a whole frame; in a Quick game one throw each in turn); all separated by
// spaces), how it ended and, from your side, this game's result, the level it was played at (GameMatch.level, null when
// the game has none, and always null for Bowling, whose `bowlingFormat` says instead "full" for the ten-frame game or
// "quick" for a Quick game of three throws each at a full rack; null for every other game) and, for a game
// started with "Play again" (Games hub Phase B), `playAgainOf` = the id of the game it followed (GameMatch.rematchOfId,
// always a game between the same two people; null otherwise), and for a game of a best of three (Games hub Phase D)
// `seriesGame` = its number in the series (1 to 5; null for a single game) and `seriesFirstGame` = the id of the
// series' first game (GameMatch.seriesId; null for the first game itself and for a single game). The server-only secret
// of Word Tiles' bag and Bowling's release wobble (GameMatch.secretSeed) is never selected.
// Nothing else exists to export: no totals, ratings or records are kept (a best of three's tally is worked out from its
// games, which are all here).

/** Most recent matches; a longer history is cut with `truncated: true`. */
export const GAME_MATCH_EXPORT_LIMIT = 500;

const personSelect = { select: { id: true, name: true, username: true, status: true } } as const;

export async function loadGameMatchExport(userId: string, hidden: HiddenState) {
  const blocked = await getBlockedEitherWayIds(userId);
  const withheld = new Set<string>([...blocked, ...hidden.peerIds]);
  const hiddenPeers = hidden.peerIds.length > 0 ? { notIn: hidden.peerIds } : undefined;
  const rows = await prisma.gameMatch.findMany({
    where: {
      isGroup: false,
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
      inviteeId: true,
      firstMoverId: true,
      level: true,
      rematchOfId: true,
      seriesGame: true,
      seriesId: true,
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
      const youFirst = firstMoverOf(row) === userId;
      return {
        id: row.id,
        game: row.gameKey,
        space: {
          kind: row.spaceKind,
          id: row.spaceKind === "CIRCLE" ? row.circleId : row.spaceKind === "COLLAB" ? row.collabId : null,
        },
        youInvited,
        otherPlayer: namedPerson(other, withheld),
        yourDisc: youFirst ? "first" : "second",
        yourColor: row.gameKey === "chess" ? (youFirst ? "white" : "black") : null,
        youBreak: row.gameKey === "pool" || row.gameKey === "snooker" ? youFirst : null,
        youMoveFirst: row.gameKey === "wordTiles" ? youFirst : null,
        yourMark: row.gameKey === "ticTacToe" ? (youFirst ? "X" : "O") : null,
        youBowlFirst: row.gameKey === "bowling" ? youFirst : null,
        level: row.gameKey === "bowling" ? null : row.level,
        bowlingFormat: row.gameKey === "bowling" ? bowlingFormatOf(row.level) : null,
        playAgainOf: row.rematchOfId,
        seriesGame: row.seriesGame,
        seriesFirstGame: row.seriesId,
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

/**
 * The "Word Tiles group games" part of the export (3-4 players, src/lib/games/word-tiles/group-match.ts): every group
 * game this person was invited to or hosted. Each: the space (kind and id), whether you hosted it, your own status
 * (invited / in / declined / didn't answer / left) and seat (turn position, 0 first), how many seats it had, the moves
 * as everyone saw them (a swap as its count only: WHICH tiles is never exported, they were someone's hidden rack;
 * "L<seat>" = that seat left), how it ended and, from your side, this game's result ("yours" only when you alone took it;
 * joint winners and games without a result read "joint_or_no_result" / "not_yours"). The other players are not named
 * here at all (you can see them in the game itself), so nothing ties the export to someone you have blocked; a game
 * with a hidden-chat peer is left out entirely unless the PIN unlock is live (the caller passes an empty HiddenState
 * then). Never the server's secret, never anyone's rack, never points (they are worked out from the moves only while you
 * look at that game).
 */
export async function loadGroupMatchExport(userId: string, hidden: HiddenState) {
  const rows = await prisma.gameMatch.findMany({
    where: {
      isGroup: true,
      players: { some: { userId } },
      ...(hidden.peerIds.length > 0 ? { NOT: { players: { some: { userId: { in: hidden.peerIds } } } } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: GAME_MATCH_EXPORT_LIMIT + 1,
    select: {
      id: true,
      spaceKind: true,
      circleId: true,
      collabId: true,
      inviterId: true,
      status: true,
      moves: true,
      groupSeats: true,
      winnerId: true,
      endReason: true,
      createdAt: true,
      respondedAt: true,
      finishedAt: true,
      players: { where: { userId }, select: { status: true, seat: true, respondedAt: true, leftAt: true } },
    },
  });
  return capList(
    rows.map((row) => {
      const me = row.players[0];
      return {
        id: row.id,
        game: "wordTiles",
        space: { kind: row.spaceKind, id: row.spaceKind === "CIRCLE" ? row.circleId : row.collabId },
        youHosted: row.inviterId === userId,
        yourStatus: me?.status ?? null,
        yourSeat: me?.seat ?? null,
        seats: row.groupSeats,
        status: row.status,
        moves: publicGroupMoveList(row.moves),
        endReason: row.endReason,
        thisGame:
          row.status !== "FINISHED" ? null : row.winnerId === userId ? "yours" : row.winnerId === null ? "joint_or_no_result" : "not_yours",
        createdAt: row.createdAt,
        answeredAt: me?.respondedAt ?? null,
        leftAt: me?.leftAt ?? null,
        endedAt: row.finishedAt,
      };
    }),
    GAME_MATCH_EXPORT_LIMIT,
  );
}
