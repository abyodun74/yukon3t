import { describe, expect, it } from "vitest";
import {
  MATCH_IDLE_TTL_MS,
  MATCH_TURN_PUSH_AWAY_MS,
  buildMatchView,
  decideMove,
  isOpenStatus,
  firstMoverOf,
  lapsedTransition,
  matchPairKey,
  matchPlayerOf,
  matchLevelOf,
  matchUserOf,
  matchMoveNotice,
  moveHandsOver,
  moveLevelStale,
  needsMatchSecret,
  MATCH_GAMES,
  MATCH_MAX_MOVES,
  opponentOf,
  playAgainAllowed,
  playAgainFirstMover,
  playAgainView,
  seenWriteDue,
  shouldPushTurn,
  replayCueMatch,
  turnUserId,
  tttVariantOf,
  type MatchEnd,
  type MatchGame,
  type MatchRow,
} from "@/lib/games/matches";
import { chooseCueBotShot } from "@/lib/games/cue/bot";
import { hashString, seededRandom } from "@/lib/games/seeded";
import { TTT_MATCH_VARIANT, TTT_VARIANTS } from "@/lib/games/tictactoe/rules";
import { formatShot } from "@/lib/games/cue/shot";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { newWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { replayWordTilesMatch } from "@/lib/games/word-tiles/match";
import { matchRandom, matchSecretCacheKey } from "@/lib/games/match-random";

// Shared match rules: who has which disc (the first mover: firstMoverId, null = the invitee), the pair key, lapses (expired invites, abandoned
// games), every move decision (not a player, stale, not started, over, not their turn, illegal, a finishing move),
// when "your turn" is pushed, and the view a player gets (only this game's result, from their side).

const INVITER = "cinviter0001";
const INVITEE = "cinvitee0001";
const now = new Date("2026-12-02T12:00:00Z");

function row(over: Partial<MatchRow> = {}): MatchRow & { updatedAt: Date } {
  return {
    id: "cmatch000001",
    gameKey: "fourInARow",
    spaceKind: "CIRCLE",
    circleId: "ccircle00001",
    collabId: null,
    inviterId: INVITER,
    inviteeId: INVITEE,
    firstMoverId: null,
    status: "ACTIVE",
    moves: "",
    moveCount: 0,
    winnerId: null,
    endReason: null,
    inviteExpiresAt: new Date(now.getTime() + 60_000),
    lastMoveAt: null,
    inviterSeenAt: null,
    inviteeSeenAt: null,
    createdAt: new Date(now.getTime() - 60_000),
    respondedAt: new Date(now.getTime() - 30_000),
    finishedAt: null,
    updatedAt: now,
    ...over,
  };
}

describe("players", () => {
  it("gives the invitee the first disc and the inviter the second", () => {
    const m = row();
    expect(matchPlayerOf(m, INVITEE)).toBe(1);
    expect(matchPlayerOf(m, INVITER)).toBe(2);
    expect(matchPlayerOf(m, "csomeoneelse")).toBeNull();
    expect(matchUserOf(m, 1)).toBe(INVITEE);
    expect(opponentOf(m, INVITER)).toBe(INVITEE);
  });

  it("reads a null first mover, or one set to the invitee, exactly as before", () => {
    for (const m of [row({ firstMoverId: null }), row({ firstMoverId: INVITEE })]) {
      expect(firstMoverOf(m)).toBe(INVITEE);
      expect(matchPlayerOf(m, INVITEE)).toBe(1);
      expect(matchPlayerOf(m, INVITER)).toBe(2);
      expect(matchUserOf(m, 1)).toBe(INVITEE);
      expect(matchUserOf(m, 2)).toBe(INVITER);
    }
  });

  it("gives an inviter who moves first the first disc, and the invitee the second", () => {
    const m = row({ firstMoverId: INVITER });
    expect(firstMoverOf(m)).toBe(INVITER);
    expect(matchPlayerOf(m, INVITER)).toBe(1);
    expect(matchPlayerOf(m, INVITEE)).toBe(2);
    expect(matchPlayerOf(m, "csomeoneelse")).toBeNull();
    expect(matchUserOf(m, 1)).toBe(INVITER);
    expect(matchUserOf(m, 2)).toBe(INVITEE);
    expect(opponentOf(m, INVITER)).toBe(INVITEE);
    // Someone who isn't a player (the CHECK refuses it) never takes the first disc: it reads as the invitee.
    expect(firstMoverOf(row({ firstMoverId: "cstranger001" }))).toBe(INVITEE);
  });

  it("keys a pair the same whoever invites", () => {
    expect(matchPairKey("fourInARow", INVITER, INVITEE)).toBe(matchPairKey("fourInARow", INVITEE, INVITER));
    expect(isOpenStatus("INVITED")).toBe(true);
    expect(isOpenStatus("ACTIVE")).toBe(true);
    for (const s of ["FINISHED", "DECLINED", "CANCELLED", "EXPIRED"] as const) expect(isOpenStatus(s)).toBe(false);
  });
});

describe("lapses", () => {
  it("expires an unanswered invite at its time, and nothing before", () => {
    expect(lapsedTransition(row({ status: "INVITED", inviteExpiresAt: new Date(now.getTime() + 1) }), now)).toBeNull();
    expect(lapsedTransition(row({ status: "INVITED", inviteExpiresAt: now }), now)).toEqual({ status: "EXPIRED" });
  });

  it("ends an idle active game with no result after a week, counting from the last move or the start", () => {
    const old = new Date(now.getTime() - MATCH_IDLE_TTL_MS);
    expect(lapsedTransition(row({ lastMoveAt: old }), now)).toEqual({ status: "FINISHED", endReason: "ABANDONED" });
    expect(lapsedTransition(row({ lastMoveAt: null, respondedAt: old }), now)).toEqual({ status: "FINISHED", endReason: "ABANDONED" });
    expect(lapsedTransition(row({ lastMoveAt: new Date(old.getTime() + 1) }), now)).toBeNull();
    expect(lapsedTransition(row({ status: "FINISHED", lastMoveAt: old }), now)).toBeNull();
  });
});

describe("moves", () => {
  it("lets only the player whose turn it is move, starting with the invitee", () => {
    expect(decideMove(row(), INVITER, 3, 0)).toEqual({ ok: false, error: "not_your_turn" });
    const first = decideMove(row(), INVITEE, 3, 0);
    expect(first.ok).toBe(true);
    expect(decideMove(row({ moves: "3", moveCount: 1 }), INVITEE, 3, 1)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove(row({ moves: "3", moveCount: 1 }), INVITER, 3, 1).ok).toBe(true);
    expect(turnUserId(row())).toBe(INVITEE);
    expect(turnUserId(row({ moves: "3", moveCount: 1 }))).toBe(INVITER);
  });

  it("refuses a stale board (a double tap) before anything else", () => {
    expect(decideMove(row({ moves: "3", moveCount: 1 }), INVITEE, 2, 0)).toEqual({ ok: false, error: "stale" });
    expect(decideMove(row({ status: "FINISHED", moves: "3", moveCount: 1 }), INVITER, 2, 0)).toEqual({ ok: false, error: "stale" });
  });

  it("refuses someone who isn't a player, a game not started, and a game that is over", () => {
    expect(decideMove(row(), "cstranger001", 3, 0)).toEqual({ ok: false, error: "not_found" });
    expect(decideMove(row({ status: "INVITED" }), INVITEE, 3, 0)).toEqual({ ok: false, error: "not_invited" });
    for (const status of ["FINISHED", "DECLINED", "CANCELLED", "EXPIRED"] as const) {
      expect(decideMove(row({ status }), INVITEE, 3, 0)).toEqual({ ok: false, error: "finished" });
    }
  });

  it("refuses a full column", () => {
    const moves = "000000";
    expect(decideMove(row({ moves, moveCount: 6 }), INVITEE, 0, 6)).toEqual({ ok: false, error: "illegal_move" });
  });

  it("finishes the game with the line's player, or a draw on a full board", () => {
    // Invitee (first disc): columns 0,1,2 then 3 across the bottom.
    const win = decideMove(row({ moves: "061626", moveCount: 6 }), INVITEE, 3, 6);
    expect(win).toMatchObject({ ok: true, finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITEE } });
    const inviterWin = decideMove(row({ moves: "6061525", moveCount: 7 }), INVITER, 3, 7);
    expect(inviterWin).toMatchObject({ ok: true, finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITER } });
    const draw = "51043413333421552146653025141046005206226";
    const last = decideMove(row({ moves: draw, moveCount: draw.length }), INVITER, 6, draw.length);
    expect(last).toMatchObject({ ok: true, finished: { endReason: "DRAW", winnerId: null } });
  });
});

describe("turn notices", () => {
  it("are pushed only to someone not looking at the game", () => {
    expect(shouldPushTurn(null, now)).toBe(true);
    expect(shouldPushTurn(new Date(now.getTime() - MATCH_TURN_PUSH_AWAY_MS), now)).toBe(true);
    expect(shouldPushTurn(new Date(now.getTime() - 5_000), now)).toBe(false);
    expect(seenWriteDue(null, now)).toBe(true);
    expect(seenWriteDue(new Date(now.getTime() - 1_000), now)).toBe(false);
  });
});

describe("the view", () => {
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const person = { id: INVITER, name: "Amara", username: "amara" };

  it("shows whose turn it is and only this game's result, from each side", () => {
    const active = buildMatchView(row({ moves: "3", moveCount: 1 }), INVITER, person, space)!;
    expect(active).toMatchObject({ you: 2, youInvited: true, turn: "you", result: null, status: "ACTIVE" });
    const done = row({ status: "FINISHED", endReason: "FOUR_IN_A_ROW", winnerId: INVITEE, moves: "0616263", moveCount: 7 });
    expect(buildMatchView(done, INVITEE, person, space)!.result).toEqual({ endReason: "FOUR_IN_A_ROW", winner: "you" });
    expect(buildMatchView(done, INVITER, person, space)!.result).toEqual({ endReason: "FOUR_IN_A_ROW", winner: "them" });
    expect(buildMatchView(done, INVITER, person, space)!.turn).toBeNull();
    expect(buildMatchView(row(), "cstranger001", person, space)).toBeNull();
  });

  it("carries nothing but this match: no totals, ratings or records (a single game has no series)", () => {
    const view = buildMatchView(row(), INVITEE, person, space)!;
    expect(Object.keys(view).sort()).toEqual(
      ["game", "id", "inviteExpiresAt", "level", "moveCount", "moves", "opponent", "playAgain", "result", "series", "space", "status", "turn", "updatedAt", "you", "youInvited"].sort(),
    );
    expect(view.series).toBeNull();
    expect(view.level).toBeNull();
  });

  it("carries a best of three's tally from the series state only, mirrored for the two players (Phase D)", () => {
    const series = {
      rootId: "cmatch000001",
      games: 2,
      lastId: "cmatch000002",
      taken: { [INVITER]: 1, [INVITEE]: 0 },
      over: false,
      outcome: null,
      ids: ["cmatch000001", "cmatch000002"],
    };
    const game2 = row({ id: "cmatch000002", seriesGame: 2, seriesId: "cmatch000001" });
    expect(buildMatchView(game2, INVITER, person, space, {}, null, series)!.series).toEqual({ game: 2, you: 1, them: 0, over: false, outcome: null, bestOf: 3 });
    expect(buildMatchView(game2, INVITEE, person, space, {}, null, series)!.series).toEqual({ game: 2, you: 0, them: 1, over: false, outcome: null, bestOf: 3 });
  });

  it("plays a match between two connections (Phase C) by the same rules, its venue named by the screen, not the server", () => {
    const venue = { kind: "CONNECTION" as const, id: null, name: null };
    const match = row({ spaceKind: "CONNECTION", circleId: null, moves: "3", moveCount: 1 });
    expect(buildMatchView(match, INVITER, person, venue)).toMatchObject({ space: venue, you: 2, turn: "you" });
    expect(decideMove(match, INVITER, 4, 1)).toMatchObject({ ok: true, moves: "34", moveCount: 2 });
    expect(decideMove(match, INVITEE, 4, 1)).toEqual({ ok: false, error: "not_your_turn" });
    const done = row({ spaceKind: "CONNECTION", circleId: null, status: "FINISHED", endReason: "RESIGNED", winnerId: INVITEE });
    expect(buildMatchView(done, INVITEE, person, venue)).toMatchObject({ result: { endReason: "RESIGNED", winner: "you" }, playAgain: { state: "available" } });
  });
});

describe("play again (Phase B)", () => {
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const person = { id: INVITER, name: "Amara", username: "amara" };
  const RESULTS: MatchEnd[] = ["FOUR_IN_A_ROW", "CHECKMATE", "EIGHT_BALL", "EIGHT_BALL_FOUL", "FINAL_BLACK", "FINAL_BLACK_FOUL", "FINAL_TALLY", "DRAW", "RESIGNED"];
  const done = (endReason: MatchEnd, over: Partial<MatchRow> = {}) => row({ status: "FINISHED", endReason, ...over });

  it("is offered on every real result, never after ABANDONED or ENDED, and never on a game that isn't finished", () => {
    for (const endReason of RESULTS) expect(playAgainAllowed(done(endReason)), endReason).toBe(true);
    for (const endReason of ["ABANDONED", "ENDED"] as const) expect(playAgainAllowed(done(endReason)), endReason).toBe(false);
    for (const status of ["INVITED", "ACTIVE", "DECLINED", "CANCELLED", "EXPIRED"] as const) {
      expect(playAgainAllowed(row({ status, endReason: "RESIGNED" })), status).toBe(false);
    }
    expect(playAgainAllowed(row({ status: "FINISHED", endReason: null }))).toBe(false);
  });

  it("gives the first move to whoever did not have it: a null (older) row or the invitee first -> the inviter, and back", () => {
    expect(playAgainFirstMover(row({ firstMoverId: null }))).toBe(INVITER);
    expect(playAgainFirstMover(row({ firstMoverId: INVITEE }))).toBe(INVITER);
    expect(playAgainFirstMover(row({ firstMoverId: INVITER }))).toBe(INVITEE);
    // Whoever invites the new game, it keeps alternating: A first, then B, then A.
    const a = row({ firstMoverId: INVITER });
    const b = row({ inviterId: INVITEE, inviteeId: INVITER, firstMoverId: playAgainFirstMover(a) });
    expect(firstMoverOf(b)).toBe(INVITEE);
    const c = row({ firstMoverId: playAgainFirstMover(b) });
    expect(firstMoverOf(c)).toBe(INVITER);
  });

  it("says where each player stands: available, asked by you, asked by them, started", () => {
    const finished = done("RESIGNED");
    expect(playAgainView(finished, INVITER, null)).toEqual({ state: "available" });
    const asked = { id: "cmatch000002", status: "INVITED" as const, inviterId: INVITEE };
    expect(playAgainView(finished, INVITEE, asked)).toEqual({ state: "invitedByYou", matchId: "cmatch000002" });
    expect(playAgainView(finished, INVITER, asked)).toEqual({ state: "invitedYou", matchId: "cmatch000002" });
    for (const status of ["ACTIVE", "FINISHED"] as const) {
      expect(playAgainView(finished, INVITER, { ...asked, status })).toEqual({ state: "started", matchId: "cmatch000002" });
      expect(playAgainView(finished, INVITEE, { ...asked, status })).toEqual({ state: "started", matchId: "cmatch000002" });
    }
    // A play-again game that no longer stands reads as none.
    for (const status of ["DECLINED", "CANCELLED", "EXPIRED"] as const) {
      expect(playAgainView(finished, INVITER, { ...asked, status })).toEqual({ state: "available" });
    }
    expect(playAgainView(done("ABANDONED"), INVITER, asked)).toBeNull();
    expect(playAgainView(row(), INVITER, null)).toBeNull();
  });

  it("puts it in the view, built purely from the row and the play-again row the server passes", () => {
    const finished = done("FOUR_IN_A_ROW", { winnerId: INVITEE, moves: "0616263", moveCount: 7 });
    expect(buildMatchView(finished, INVITEE, person, space)!.playAgain).toEqual({ state: "available" });
    const asked = { id: "cmatch000002", status: "INVITED" as const, inviterId: INVITER };
    expect(buildMatchView(finished, INVITEE, person, space, {}, asked)!.playAgain).toEqual({ state: "invitedYou", matchId: "cmatch000002" });
    expect(buildMatchView(finished, INVITER, person, space, {}, asked)!.playAgain).toEqual({ state: "invitedByYou", matchId: "cmatch000002" });
    expect(buildMatchView(row(), INVITEE, person, space, {}, asked)!.playAgain).toBeNull();
    expect(buildMatchView(done("ENDED"), INVITEE, person, space, {}, null)!.playAgain).toBeNull();
  });
});

describe("chess (Phase 4)", () => {
  const chess = (over: Partial<MatchRow> = {}) => row({ gameKey: "chess", ...over });

  it("lets the invitee (White) move first, then alternates, by UCI", () => {
    expect(turnUserId(chess())).toBe(INVITEE);
    expect(decideMove(chess(), INVITER, "e7e5", 0)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove(chess(), INVITEE, "e2e4", 0)).toEqual({ ok: true, moves: "e2e4", moveCount: 1, finished: null });
    expect(turnUserId(chess({ moves: "e2e4", moveCount: 1 }))).toBe(INVITER);
    expect(decideMove(chess({ moves: "e2e4", moveCount: 1 }), INVITER, "e7e5", 1)).toMatchObject({ ok: true, moves: "e2e4 e7e5" });
  });

  it("refuses an illegal move and the wrong kind of move for the game", () => {
    expect(decideMove(chess(), INVITEE, "e2e5", 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(chess(), INVITEE, 3, 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(row(), INVITEE, "e2e4", 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(row({ gameKey: "kakuro" }), INVITEE, 3, 0)).toEqual({ ok: false, error: "finished" });
  });

  it("finishes on checkmate (the mating player takes the game) and on a draw", () => {
    const mate = decideMove(chess({ moves: "f2f3 e7e5 g2g4", moveCount: 3 }), INVITER, "d8h4", 3);
    expect(mate).toMatchObject({ ok: true, finished: { endReason: "CHECKMATE", winnerId: INVITER } });
    const loyd = "e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6";
    const stalemate = decideMove(chess({ moves: loyd, moveCount: 18 }), INVITEE, "c8e6", 18);
    expect(stalemate).toMatchObject({ ok: true, finished: { endReason: "DRAW", winnerId: null } });
    const view = buildMatchView(
      chess({ status: "FINISHED", endReason: "CHECKMATE", winnerId: INVITER, moves: "f2f3 e7e5 g2g4 d8h4", moveCount: 4 }),
      INVITEE,
      { id: INVITER, name: "Amara", username: "amara" },
      { kind: "CIRCLE", id: "ccircle00001", name: "Runners" },
    )!;
    expect(view).toMatchObject({ game: "chess", you: 1, result: { endReason: "CHECKMATE", winner: "them" }, turn: null });
  });
});

describe("Tic-Tac-Toe (Phase 9)", () => {
  const ttt = (over: Partial<MatchRow> = {}) => row({ gameKey: "ticTacToe", ...over });

  it("lets the invitee (X) move first on the 5x5 board, then alternates, one letter a square", () => {
    expect(turnUserId(ttt())).toBe(INVITEE);
    expect(decideMove(ttt(), INVITER, "m", 0)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove(ttt(), INVITEE, "m", 0)).toEqual({ ok: true, moves: "m", moveCount: 1, finished: null });
    expect(turnUserId(ttt({ moves: "m", moveCount: 1 }))).toBe(INVITER);
    expect(decideMove(ttt({ moves: "m", moveCount: 1 }), INVITER, "a", 1)).toMatchObject({ ok: true, moves: "ma" });
  });

  it("refuses a taken square, a square off the board and the wrong kind of move", () => {
    expect(decideMove(ttt({ moves: "m", moveCount: 1 }), INVITER, "m", 1)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt(), INVITEE, "z", 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt(), INVITEE, "ab", 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt(), INVITEE, 3, 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt(), INVITEE, "e2e4", 0)).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(row(), INVITEE, "a", 0)).toEqual({ ok: false, error: "illegal_move" });
  });

  it("finishes on four in a row (the line's maker takes the game) and on a full board (a draw)", () => {
    // X: a b c, O: f g h; X plays d = four across the top.
    const line = decideMove(ttt({ moves: "afbgch", moveCount: 6 }), INVITEE, "d", 6);
    expect(line).toMatchObject({ ok: true, moves: "afbgchd", finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITEE } });
    // Three in a row is not enough on this board.
    expect(decideMove(ttt({ moves: "afbg", moveCount: 4 }), INVITEE, "c", 4)).toMatchObject({ ok: true, finished: null });
    expect(decideMove(ttt({ moves: "afbgchd", moveCount: 7 }), INVITER, "i", 7)).toEqual({ ok: false, error: "finished" });
    // A full board without a line of four: rows alternate pattern XXOOX / OOXXO, shifted so no column or diagonal has four.
    const rows = ["XXOOX", "OOXXO", "XXOOX", "OOXXO", "XXOOX"];
    const xs: number[] = [];
    const os: number[] = [];
    rows.join("").split("").forEach((m, i) => (m === "X" ? xs : os).push(i));
    expect(xs.length).toBe(13);
    const order: number[] = [];
    for (let i = 0; i < 12; i++) order.push(xs[i], os[i]);
    const letters = order.map((c) => "abcdefghijklmnopqrstuvwxy"[c]).join("");
    const last = "abcdefghijklmnopqrstuvwxy"[xs[12]];
    const draw = decideMove(ttt({ moves: letters, moveCount: 24 }), INVITEE, last, 24);
    expect(draw).toMatchObject({ ok: true, finished: { endReason: "DRAW", winnerId: null } });
  });
});

describe("an inviter who moves first (firstMoverId)", () => {
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const person = { id: INVITEE, name: "Bo", username: "bo" };
  const flip = (id: string | null) => (id === INVITER ? INVITEE : id === INVITEE ? INVITER : id);

  /**
   * Plays `moves` one at a time through decideMove twice, once with the invitee first (firstMoverId null) and once with
   * the inviter first, checking at every step that the stored list is the same, that only the side to move may move
   * (the other gets not_your_turn), that the side to move is the other person in the flipped match, and that a winner
   * flips too. Answers both final rows.
   */
  function playBoth(game: MatchGame, moves: readonly (number | string)[], ctx: Parameters<typeof decideMove>[4] = {}) {
    let a = row({ gameKey: game });
    let b = row({ gameKey: game, firstMoverId: INVITER });
    for (const move of moves) {
      const turnA = turnUserId(a, ctx);
      const turnB = turnUserId(b, ctx);
      expect(turnA).not.toBeNull();
      expect(turnB).toBe(flip(turnA));
      expect(decideMove(a, flip(turnA)!, move, a.moveCount, ctx)).toEqual({ ok: false, error: "not_your_turn" });
      expect(decideMove(b, flip(turnB)!, move, b.moveCount, ctx)).toEqual({ ok: false, error: "not_your_turn" });
      const da = decideMove(a, turnA!, move, a.moveCount, ctx);
      const db = decideMove(b, turnB!, move, b.moveCount, ctx);
      if (!da.ok || !db.ok) throw new Error(`${game}: ${JSON.stringify([da, db])}`);
      expect(db.moves).toBe(da.moves);
      expect(db.moveCount).toBe(da.moveCount);
      expect(db.finished?.endReason).toBe(da.finished?.endReason);
      expect(db.finished?.winnerId ?? null).toBe(flip(da.finished?.winnerId ?? null));
      const status = da.finished ? ("FINISHED" as const) : ("ACTIVE" as const);
      a = row({ gameKey: game, moves: da.moves, moveCount: da.moveCount, status, winnerId: da.finished?.winnerId ?? null, endReason: da.finished?.endReason ?? null });
      b = row({ gameKey: game, firstMoverId: INVITER, moves: db.moves, moveCount: db.moveCount, status, winnerId: db.finished?.winnerId ?? null, endReason: db.finished?.endReason ?? null });
    }
    return { a, b };
  }

  it("Four in a Row: the inviter drops the first disc and takes the game with the first player's line", () => {
    expect(turnUserId(row({ firstMoverId: INVITER }))).toBe(INVITER);
    expect(decideMove(row({ firstMoverId: INVITER }), INVITEE, 3, 0)).toEqual({ ok: false, error: "not_your_turn" });
    const { b } = playBoth("fourInARow", [0, 6, 1, 6, 2, 6, 3]);
    expect(b).toMatchObject({ status: "FINISHED", winnerId: INVITER });
    const win = decideMove(row({ firstMoverId: INVITER, moves: "061626", moveCount: 6 }), INVITER, 3, 6);
    expect(win).toMatchObject({ ok: true, finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITER } });
  });

  it("Chess: the inviter is White and moves first; the mated side flips with them", () => {
    expect(turnUserId(row({ gameKey: "chess", firstMoverId: INVITER }))).toBe(INVITER);
    const { a, b } = playBoth("chess", ["f2f3", "e7e5", "g2g4", "d8h4"]);
    expect(a.winnerId).toBe(INVITER);
    expect(b.winnerId).toBe(INVITEE);
    const view = buildMatchView(b, INVITER, person, space)!;
    expect(view).toMatchObject({ you: 1, youInvited: true, result: { endReason: "CHECKMATE", winner: "them" } });
    expect(buildMatchView(b, INVITEE, { ...person, id: INVITER }, space)).toMatchObject({ you: 2, youInvited: false, result: { winner: "you" } });
  });

  it("Tic-Tac-Toe: the inviter is X and moves first", () => {
    expect(turnUserId(row({ gameKey: "ticTacToe", firstMoverId: INVITER }))).toBe(INVITER);
    const { b } = playBoth("ticTacToe", ["a", "f", "b", "g", "c", "h", "d"]);
    expect(b).toMatchObject({ status: "FINISHED", winnerId: INVITER });
  });

  it.each(["pool", "snooker"] as const)("%s: the inviter breaks, and every later shot's shooter flips with them", (game) => {
    const place = game === "pool" ? { x: 400, y: 635 } : { x: 600, y: 860 };
    expect(turnUserId(row({ gameKey: game, firstMoverId: INVITER }))).toBe(INVITER);
    const shots: string[] = [formatShot({ angle: 0, power: 100, side: 0, follow: 0, place })];
    for (let n = 1; n < 10; n++) {
      const state = replayCueMatch(game, shots.join(" "))!;
      if (state.over) break;
      shots.push(formatShot(chooseCueBotShot(state, "beginner", 7, n)));
    }
    playBoth(game, shots);
  });

  it("Word Tiles: the inviter moves first and is dealt the first rack", () => {
    const ctx = { wordTiles: { dict: wordTilesDictionary(), random: wordTilesMatchRandom(newWordTilesMatchSecret()), cacheKey: "cfirstmover1" } };
    expect(turnUserId(row({ gameKey: "wordTiles", firstMoverId: INVITER }), ctx)).toBe(INVITER);
    const { a, b } = playBoth("wordTiles", ["-", "-", "-"], ctx);
    const state = replayWordTilesMatch(b.moves, ctx.wordTiles, ctx.wordTiles.cacheKey)!;
    expect(buildMatchView(b, INVITER, person, space, ctx)!.wordTiles!.rack).toBe(state.racks[0]);
    expect(buildMatchView(b, INVITEE, { ...person, id: INVITER }, space, ctx)!.wordTiles!.rack).toBe(state.racks[1]);
    expect(buildMatchView(a, INVITEE, { ...person, id: INVITER }, space, ctx)!.wordTiles!.rack).toBe(state.racks[0]);
  });

  it("shows each side its own disc and turn in the view, and keeps youInvited about the invite only", () => {
    const m = row({ firstMoverId: INVITER });
    expect(buildMatchView(m, INVITER, person, space)).toMatchObject({ you: 1, youInvited: true, turn: "you" });
    expect(buildMatchView(m, INVITEE, { ...person, id: INVITER }, space)).toMatchObject({ you: 2, youInvited: false, turn: "them" });
    expect(buildMatchView(row(), INVITER, person, space)).toMatchObject({ you: 2, youInvited: true, turn: "them" });
  });
});

// ---------- Phase E: Tic-Tac-Toe levels in a match with someone ----------

describe("Tic-Tac-Toe levels in a match (Phase E)", () => {
  const LETTERS = "abcdefghijklmnopqrstuvwxy";
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const person = { id: INVITER, name: "Al", username: "al" };
  const ttt = (level: string | null, over: Partial<MatchRow> = {}) => row({ gameKey: "ticTacToe", level, ...over });
  const letters = (cells: number[]) => cells.map((c) => LETTERS[c]).join("");
  /** Alternating X / O order (X first) of a final board written as rows of "X" / "O". */
  const orderOf = (rows: string[]) => {
    const xs: number[] = [];
    const os: number[] = [];
    rows.join("").split("").forEach((m, i) => (m === "X" ? xs : os).push(i));
    const order: number[] = [];
    for (let i = 0; i < xs.length; i++) order.push(xs[i], ...(i < os.length ? [os[i]] : []));
    return order;
  };

  it("maps each level to its board, and no level (or anything else) to the Expert 5 x 5 board as before", () => {
    expect(tttVariantOf("beginner")).toEqual({ size: 3, connect: 3 });
    expect(tttVariantOf("intermediate")).toEqual({ size: 4, connect: 3 });
    expect(tttVariantOf("expert")).toEqual({ size: 5, connect: 4 });
    for (const none of [null, undefined, "", "Expert", "master", "beginner "]) expect(tttVariantOf(none), String(none)).toBe(TTT_MATCH_VARIANT);
    expect(TTT_MATCH_VARIANT).toBe(TTT_VARIANTS.expert);
    expect(matchLevelOf("intermediate")).toBe("intermediate");
    for (const bad of [null, undefined, 3, "EXPERT", {}]) expect(matchLevelOf(bad)).toBeNull();
  });

  it("Beginner: 3 x 3, three in a row; a square off the board or taken is refused; a full board is a draw", () => {
    // X a, O d, X b, O e, X c: the top row.
    expect(decideMove(ttt("beginner", { moves: "adbe", moveCount: 4 }), INVITEE, "c", 4)).toMatchObject({
      ok: true,
      moves: "adbec",
      finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITEE },
    });
    for (const off of ["j", "p", "y"]) expect(decideMove(ttt("beginner"), INVITEE, off, 0), off).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt("beginner"), INVITEE, "i", 0)).toMatchObject({ ok: true, moves: "i" });
    expect(decideMove(ttt("beginner", { moves: "e", moveCount: 1 }), INVITER, "e", 1)).toEqual({ ok: false, error: "illegal_move" });
    const order = orderOf(["XOX", "XOO", "OXX"]);
    const draw = decideMove(ttt("beginner", { moves: letters(order.slice(0, 8)), moveCount: 8 }), INVITEE, LETTERS[order[8]], 8);
    expect(draw).toMatchObject({ ok: true, moveCount: 9, finished: { endReason: "DRAW", winnerId: null } });
    // After the end nothing more is taken.
    expect(decideMove(ttt("beginner", { moves: "adbec", moveCount: 5 }), INVITER, "f", 5)).toEqual({ ok: false, error: "finished" });
  });

  it("Intermediate: 4 x 4, three in a row is enough; squares past p are off the board; a full board is a draw", () => {
    expect(decideMove(ttt("intermediate", { moves: "aebf", moveCount: 4 }), INVITEE, "c", 4)).toMatchObject({
      ok: true,
      finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITEE },
    });
    // Diagonal down-left: d, g, j (row 0 col 3, row 1 col 2, row 2 col 1).
    expect(decideMove(ttt("intermediate", { moves: "dagb", moveCount: 4 }), INVITEE, "j", 4)).toMatchObject({ ok: true, finished: { winnerId: INVITEE } });
    for (const off of ["q", "t", "y"]) expect(decideMove(ttt("intermediate"), INVITEE, off, 0), off).toEqual({ ok: false, error: "illegal_move" });
    expect(decideMove(ttt("intermediate"), INVITEE, "p", 0)).toMatchObject({ ok: true, moves: "p" });
    expect(decideMove(ttt("intermediate", { moves: "p", moveCount: 1 }), INVITER, "p", 1)).toEqual({ ok: false, error: "illegal_move" });
    const order = orderOf(["XXOO", "OOXX", "XXOO", "OOXX"]);
    expect(order).toHaveLength(16);
    const draw = decideMove(ttt("intermediate", { moves: letters(order.slice(0, 15)), moveCount: 15 }), INVITER, LETTERS[order[15]], 15);
    expect(draw).toMatchObject({ ok: true, moveCount: 16, finished: { endReason: "DRAW", winnerId: null } });
  });

  it("Expert and a row with no level are the same 5 x 5 board, four in a row (legacy rows unchanged)", () => {
    for (const level of ["expert", null]) {
      expect(decideMove(ttt(level, { moves: "afbgch", moveCount: 6 }), INVITEE, "d", 6), String(level)).toMatchObject({
        ok: true,
        moves: "afbgchd",
        finished: { endReason: "FOUR_IN_A_ROW", winnerId: INVITEE },
      });
      expect(decideMove(ttt(level, { moves: "afbg", moveCount: 4 }), INVITEE, "c", 4)).toMatchObject({ ok: true, finished: null });
      expect(decideMove(ttt(level), INVITEE, "y", 0)).toMatchObject({ ok: true, moves: "y" });
      expect(decideMove(ttt(level), INVITEE, "z", 0)).toEqual({ ok: false, error: "illegal_move" });
    }
    // The same stored moves are a different game on another board: on 3 x 3 the top row ended it at move five.
    expect(decideMove(ttt("beginner", { moves: "afbgch", moveCount: 6 }), INVITEE, "d", 6)).toEqual({ ok: false, error: "finished" });
  });

  it("reads the level from the row itself, whatever context is passed; a row without the field keeps the context's", () => {
    const beginner = ttt("beginner", { moves: "adbe", moveCount: 4 });
    expect(decideMove(beginner, INVITEE, "c", 4, {})).toMatchObject({ finished: { winnerId: INVITEE } });
    expect(decideMove(beginner, INVITEE, "c", 4, { level: "expert" })).toMatchObject({ finished: { winnerId: INVITEE } });
    expect(decideMove(ttt(null, { moves: "adbe", moveCount: 4 }), INVITEE, "c", 4, { level: "beginner" })).toMatchObject({ ok: true, finished: null });
    const noField = row({ gameKey: "ticTacToe", moves: "adbe", moveCount: 4 });
    expect("level" in noField).toBe(false);
    expect(decideMove(noField, INVITEE, "c", 4, { level: "beginner" })).toMatchObject({ finished: { winnerId: INVITEE } });
    expect(decideMove(noField, INVITEE, "c", 4)).toMatchObject({ ok: true, finished: null });
  });

  it("works out whose turn it is on the match's own board (a full 3 x 3 is over; the same squares on 5 x 5 are not)", () => {
    const order = orderOf(["XOX", "XOO", "OXX"]);
    const full = letters(order);
    expect(turnUserId(ttt("beginner", { moves: full, moveCount: 9 }))).toBeNull();
    expect(turnUserId(ttt(null, { moves: full, moveCount: 9 }))).toBe(INVITER);
    expect(turnUserId(ttt("expert", { moves: full, moveCount: 9 }))).toBe(INVITER);
  });

  it("puts the level in the view for Tic-Tac-Toe only (null for a match with no level and for every other game)", () => {
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      expect(buildMatchView(ttt(level), INVITEE, person, space)!.level).toBe(level);
      expect(buildMatchView(ttt(level), INVITER, { ...person, id: INVITEE }, space)!.level).toBe(level);
    }
    expect(buildMatchView(ttt(null), INVITEE, person, space)!.level).toBeNull();
    expect(buildMatchView(row({ level: "expert" }), INVITEE, person, space)!.level).toBeNull();
    expect(buildMatchView(row({ gameKey: "chess", level: "beginner" }), INVITEE, person, space)!.level).toBeNull();
    const done = buildMatchView(ttt("beginner", { moves: letters(orderOf(["XOX", "XOO", "OXX"])), moveCount: 9 }), INVITEE, person, space)!;
    expect(done.turn).toBeNull();
  });

  it("refuses a move on a 3 x 3 or 4 x 4 match unless it sends the same level (the old-tab guard), and nothing else", () => {
    for (const level of ["beginner", "intermediate"] as const) {
      expect(moveLevelStale(ttt(level), level)).toBe(false);
      expect(moveLevelStale(ttt(level), undefined)).toBe(true);
      expect(moveLevelStale(ttt(level), null)).toBe(true);
      for (const other of ["beginner", "intermediate", "expert"].filter((l) => l !== level)) expect(moveLevelStale(ttt(level), other)).toBe(true);
    }
    // Expert and no level are the 5 x 5 board an old tab draws: any move, with or without a level sent.
    for (const sent of [undefined, null, "beginner", "intermediate", "expert"]) {
      expect(moveLevelStale(ttt("expert"), sent), `expert ${String(sent)}`).toBe(false);
      expect(moveLevelStale(ttt(null), sent), String(sent)).toBe(false);
      expect(moveLevelStale(row({ gameKey: "ticTacToe" }), sent), `no field ${String(sent)}`).toBe(false);
      expect(moveLevelStale(row({ level: "beginner" }), sent), String(sent)).toBe(false);
      expect(moveLevelStale(row({ gameKey: "chess", level: "intermediate" }), sent)).toBe(false);
    }
  });

  /** An independent oracle: every straight run of `connect` squares on an n x n board, checked square by square. */
  function oracleWinner(board: number[], size: number, connect: number): 0 | 1 | 2 {
    const lines: number[][] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
          const cells: number[] = [];
          for (let k = 0; k < connect; k++) {
            const rr = r + dr * k;
            const cc = c + dc * k;
            if (rr < 0 || rr >= size || cc < 0 || cc >= size) break;
            cells.push(rr * size + cc);
          }
          if (cells.length === connect) lines.push(cells);
        }
      }
    }
    for (const line of lines) {
      const first = board[line[0]];
      if (first !== 0 && line.every((cell) => board[cell] === first)) return first as 1 | 2;
    }
    return 0;
  }

  // 1500 random games on each small board, 400 on each 5 x 5 one (a longer game replays more each move).
  it.each(["beginner", "intermediate", "expert", null] as const)("agrees with an independent oracle over many random games (%s)", (level) => {
    const { size, connect } = tttVariantOf(level);
    const random = seededRandom(hashString(`phase-e:${level}`));
    const games = size === 5 ? 400 : 1500;
    for (let game = 0; game < games; game++) {
      const board = new Array<number>(size * size).fill(0);
      let match = ttt(level);
      for (let ply = 0; ; ply++) {
        const toMove = turnUserId(match);
        const empty = board.flatMap((m, i) => (m === 0 ? [i] : []));
        if (toMove === null) {
          // Over: the oracle must agree there is a line or a full board.
          expect(oracleWinner(board, size, connect) !== 0 || empty.length === 0).toBe(true);
          break;
        }
        // Now and then a square that is taken or off this board: refused, nothing changes.
        if (random() < 0.1) {
          const bad = random() < 0.5 && ply > 0 ? board.findIndex((m) => m !== 0) : size * size + Math.floor(random() * (25 - size * size + 1));
          if (bad < 25) expect(decideMove(match, toMove, LETTERS[bad], match.moveCount)).toEqual({ ok: false, error: "illegal_move" });
        }
        const cell = empty[Math.floor(random() * empty.length)];
        const decision = decideMove(match, toMove, LETTERS[cell], match.moveCount);
        expect(decision.ok).toBe(true);
        if (!decision.ok) break;
        board[cell] = ply % 2 === 0 ? 1 : 2;
        const winner = oracleWinner(board, size, connect);
        const full = board.every((m) => m !== 0);
        if (winner) {
          expect(decision.finished).toEqual({ endReason: "FOUR_IN_A_ROW", winnerId: winner === 1 ? INVITEE : INVITER });
        } else if (full) {
          expect(decision.finished).toEqual({ endReason: "DRAW", winnerId: null });
        } else {
          expect(decision.finished).toBeNull();
        }
        match = { ...match, moves: decision.moves, moveCount: decision.moveCount, status: decision.finished ? "FINISHED" : "ACTIVE" };
      }
    }
  }, 60_000);
});

// ---------- Bowling online (part 1): two players, the server's release wobble, the end on the two totals ----------

describe("Bowling in a match (Bowling online)", () => {
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const SECRET = "3c".repeat(32);
  const STRIKE = "x150a46p72h-2";
  const GUTTER = "x400a600p50h3";
  /** The server's context for a match (matches-data.ts matchContext); `still` = no wobble, so tests aim exactly. */
  const ctxFor = (secret: string, id = "cbowl0000001") => {
    const random = matchRandom(secret);
    return { bowling: { wobble: (p: number, i: number) => random(`release:${p}:${i}`), cacheKey: matchSecretCacheKey(id, secret) } };
  };
  let stillSeq = 0;
  const still = () => ({ bowling: { wobble: () => () => 0.5, cacheKey: `still-${++stillSeq}` } });
  const bowl = (over: Partial<MatchRow> = {}) => row({ gameKey: "bowling", ...over });

  /** Plays one move for whoever's turn it is; answers the next row and the decision. */
  function step(m: ReturnType<typeof bowl>, token: string, ctx: Parameters<typeof decideMove>[4]) {
    const turn = turnUserId(m, ctx)!;
    const d = decideMove(m, turn, token, m.moveCount, ctx);
    if (!d.ok) throw new Error(d.error);
    const next = bowl({
      ...m,
      moves: d.moves,
      moveCount: d.moveCount,
      status: d.finished ? "FINISHED" : "ACTIVE",
      winnerId: d.finished?.winnerId ?? null,
      endReason: d.finished?.endReason ?? null,
    });
    return { next, d, turn };
  }

  it("is a match game whose match needs a secret (as Word Tiles'); no other game does", () => {
    expect(MATCH_GAMES).toContain("bowling");
    expect(MATCH_GAMES.filter((g) => needsMatchSecret(g))).toEqual(["wordTiles", "bowling"]);
    expect(needsMatchSecret("kakuro")).toBe(false);
    // Bowling's 42 throws change nothing: the longest list is still a chess game's cap.
    expect(MATCH_MAX_MOVES).toBe(600);
  });

  it("lets the first mover bowl first and keeps the turn for their whole frame; the other player is refused meanwhile", () => {
    const ctx = still();
    let m = bowl();
    expect(turnUserId(m, ctx)).toBe(INVITEE);
    expect(decideMove(m, INVITER, GUTTER, 0, ctx)).toEqual({ ok: false, error: "not_your_turn" });
    const first = step(m, GUTTER, ctx);
    expect(first.d).toEqual({ ok: true, moves: GUTTER, moveCount: 1, finished: null });
    expect(moveHandsOver(m, INVITEE, first.d as never, ctx)).toBe(false);
    m = first.next;
    expect(turnUserId(m, ctx)).toBe(INVITEE);
    expect(decideMove(m, INVITER, GUTTER, 1, ctx)).toEqual({ ok: false, error: "not_your_turn" });
    const second = step(m, GUTTER, ctx);
    expect(moveHandsOver(m, INVITEE, second.d as never, ctx)).toBe(true);
    m = second.next;
    expect(turnUserId(m, ctx)).toBe(INVITER);
    // A strike ends the frame at once: the turn passes after one ball.
    const strike = step(m, STRIKE, ctx);
    expect(strike.turn).toBe(INVITER);
    expect(moveHandsOver(m, INVITER, strike.d as never, ctx)).toBe(true);
    expect(turnUserId(strike.next, ctx)).toBe(INVITEE);
  });

  it("refuses a stale board, someone else, an unstarted or finished game, and any other game's move", () => {
    const ctx = still();
    const m = bowl({ moves: GUTTER, moveCount: 1 });
    expect(decideMove(m, INVITEE, GUTTER, 0, ctx)).toEqual({ ok: false, error: "stale" });
    expect(decideMove(m, "cstranger001", GUTTER, 1, ctx)).toEqual({ ok: false, error: "not_found" });
    expect(decideMove(bowl({ status: "INVITED" }), INVITEE, GUTTER, 0, ctx)).toEqual({ ok: false, error: "not_invited" });
    for (const wrong of ["e2e4", "a17950p62s0f-1", "P77C78A", "-", "a", 3, "x999a0p50h0"]) {
      expect(decideMove(m, INVITEE, wrong, 1, ctx), String(wrong)).toEqual({ ok: false, error: "illegal_move" });
    }
    // A throw token is no move in any other game.
    for (const game of MATCH_GAMES.filter((g) => g !== "bowling" && g !== "wordTiles")) {
      expect(decideMove(row({ gameKey: game }), INVITEE, GUTTER, 0), game).toEqual({ ok: false, error: "illegal_move" });
    }
    // Without the server's context there is no game (a browser never referees).
    expect(turnUserId(bowl())).toBeNull();
    expect(decideMove(bowl(), INVITEE, GUTTER, 0)).toEqual({ ok: false, error: "finished" });
    expect(buildMatchView(bowl(), INVITEE, { id: INVITER, name: "A", username: "a" }, space)).toBeNull();
  });

  it("ends on the two totals once both finished ten frames: the higher takes it (FINAL_TALLY), equal is a draw; nothing after", () => {
    const play = (pick: (turn: string, ball: number) => string, firstMoverId: string | null = null) => {
      const ctx = still();
      let m = bowl({ firstMoverId });
      let last: string | null = null;
      let ball = 0;
      const notices: boolean[] = [];
      while (m.status === "ACTIVE") {
        const turn = turnUserId(m, ctx)!;
        ball = turn === last ? ball + 1 : 0;
        last = turn;
        const s = step(m, pick(turn, ball), ctx);
        notices.push(moveHandsOver(m, turn, s.d as never, ctx));
        if (s.d.ok && s.d.finished) expect(notices[notices.length - 1]).toBe(true);
        m = s.next;
      }
      expect(decideMove(m, INVITEE, GUTTER, m.moveCount, ctx)).toEqual({ ok: false, error: "finished" });
      return { m, notices };
    };
    // The first mover strikes every ball, the other spares every frame (gutter, then the strike line): 300 to 100.
    const won = play((turn, ball) => (turn === INVITEE ? STRIKE : ball === 1 ? STRIKE : GUTTER));
    expect(won.m).toMatchObject({ status: "FINISHED", endReason: "FINAL_TALLY", winnerId: INVITEE, moveCount: 33 });
    // A notice goes out only when the turn changes hands or the game ends: never after the spare bowler's first ball,
    // nor during the tenth frame's bonus balls (19 hand-overs, then the end).
    expect(won.notices.filter(Boolean)).toHaveLength(20);
    const lost = play((turn, ball) => (turn === INVITER ? STRIKE : ball === 1 ? STRIKE : GUTTER));
    expect(lost.m).toMatchObject({ endReason: "FINAL_TALLY", winnerId: INVITER });
    const draw = play(() => GUTTER);
    expect(draw.m).toMatchObject({ status: "FINISHED", endReason: "DRAW", winnerId: null, moveCount: 40 });
    const perfect = play(() => STRIKE);
    expect(perfect.m).toMatchObject({ endReason: "DRAW", winnerId: null, moveCount: 24 });
    // An inviter who moves first (Play again / Next game) is game player 0: their strikes now take it.
    const flipped = play((turn, ball) => (turn === INVITER ? STRIKE : ball === 1 ? STRIKE : GUTTER), INVITER);
    expect(flipped.m).toMatchObject({ endReason: "FINAL_TALLY", winnerId: INVITER, moveCount: 33 });
  });

  it("plays the same throws for an inviter who moves first, the sides flipped (the shared first-mover check)", () => {
    const ctx = ctxFor(SECRET);
    let a = bowl();
    let b = bowl({ firstMoverId: INVITER });
    for (const token of ["x0a0p60h0", "x10a5p70h1", "x-20a-10p50h0", "x0a0p90h-1", "x5a3p55h2"]) {
      const ta = turnUserId(a, ctx)!;
      const tb = turnUserId(b, ctx)!;
      expect(tb).toBe(ta === INVITER ? INVITEE : INVITER);
      a = step(a, token, ctx).next;
      b = step(b, token, ctx).next;
      expect(b.moves).toBe(a.moves);
    }
  });

  it("releases each throw from the match's secret: another secret, another release; the stored moves are the aimed tokens", () => {
    const person = { id: INVITER, name: "Amara", username: "amara" };
    const throwOnce = (secret: string) => {
      const ctx = ctxFor(secret);
      const s = step(bowl(), "x0a0p100h0", ctx);
      return { s, view: buildMatchView(s.next, INVITEE, person, space, ctx)! };
    };
    const one = throwOnce(SECRET);
    const again = throwOnce(SECRET);
    const other = throwOnce("d4".repeat(32));
    expect(one.s.next.moves).toBe("x0a0p100h0");
    expect(one.view.moves).toBe("x0a0p100h0");
    expect(one.view.bowling!.throws[0].released).toEqual(again.view.bowling!.throws[0].released);
    // Power 100 wobbles over hundreds of combinations; these two fixed secrets release it differently.
    expect(one.view.bowling!.throws[0].released).not.toEqual(other.view.bowling!.throws[0].released);
  });

  it("puts the game in both players' views (same throws, own side), never the secret, and keeps every other game's view unchanged", () => {
    const ctx = ctxFor(SECRET);
    let m = bowl({ secretSeed: SECRET });
    for (const token of ["x0a0p60h0", "x10a5p70h1", "x-20a-10p50h0"]) m = step(m, token, ctx).next;
    m = { ...m, secretSeed: SECRET };
    const mine = buildMatchView(m, INVITEE, { id: INVITER, name: "Amara", username: "amara" }, space, ctx)!;
    const theirs = buildMatchView(m, INVITER, { id: INVITEE, name: "Bola", username: "bola" }, space, ctx)!;
    expect(mine.you).toBe(1);
    expect(theirs.you).toBe(2);
    expect(mine.bowling).toEqual(theirs.bowling);
    expect(mine.bowling!.throws).toHaveLength(3);
    expect(mine.level).toBeNull();
    for (const v of [mine, theirs]) {
      const json = JSON.stringify(v);
      expect(json).not.toContain(SECRET);
      expect(json).not.toMatch(/secret|cacheKey|wobble/i);
      expect(json).not.toContain(ctx.bowling.cacheKey.split(":")[1]);
    }
    expect(mine.turn).toBe(turnUserId(m, ctx) === INVITEE ? "you" : "them");
    // Every other game's view has no bowling key, as before.
    expect(buildMatchView(row(), INVITEE, { id: INVITER, name: "A", username: "a" }, space)).not.toHaveProperty("bowling");
  });

  it("hands every other game's move over exactly as before (a notice every move, a Pool pot that keeps the turn included)", () => {
    const fake = { ok: true as const, moves: "3", moveCount: 1, finished: null };
    for (const game of MATCH_GAMES.filter((g) => g !== "bowling")) expect(moveHandsOver(row({ gameKey: game }), INVITEE, fake), game).toBe(true);
  });
});

describe("matchMoveNotice (the other player's turn row after a move)", () => {
  const MOVER = "u-mover";
  const OTHER = "u-other";

  it("names the game for an ordinary move, in every match game", () => {
    for (const game of MATCH_GAMES) expect(matchMoveNotice(game, MOVER, OTHER, null), game).toEqual({ kind: "game_turn", game });
  });

  it("says how a finished game stands for the person told: the mover's, theirs, a draw, or no result", () => {
    expect(matchMoveNotice("fourInARow", MOVER, OTHER, { endReason: "FOUR_IN_A_ROW", winnerId: MOVER })).toEqual({
      kind: "game_over",
      game: "fourInARow",
      outcome: "theirs",
    });
    // A foul on the 8-ball or the final black hands the game to the other player.
    expect(matchMoveNotice("pool", MOVER, OTHER, { endReason: "EIGHT_BALL_FOUL", winnerId: OTHER })).toMatchObject({ outcome: "yours" });
    expect(matchMoveNotice("snooker", MOVER, OTHER, { endReason: "FINAL_BLACK_FOUL", winnerId: OTHER })).toMatchObject({ outcome: "yours" });
    expect(matchMoveNotice("bowling", MOVER, OTHER, { endReason: "FINAL_TALLY", winnerId: OTHER })).toMatchObject({ outcome: "yours" });
    expect(matchMoveNotice("chess", MOVER, OTHER, { endReason: "DRAW", winnerId: null })).toMatchObject({ outcome: "draw" });
    expect(matchMoveNotice("wordTiles", MOVER, OTHER, { endReason: "FINAL_TALLY", winnerId: null })).toMatchObject({ outcome: "ended" });
  });

  it("leaves a game no notice names to the row's generic sentence", () => {
    expect(matchMoveNotice("sudoku", MOVER, OTHER, null)).toBeUndefined();
  });
});

// ---------- Bowling online: Quick game (GameMatch.level "quick": three throws each, alternating, pins added up) ----------

describe("Bowling Quick game in a match", () => {
  const space = { kind: "CIRCLE" as const, id: "ccircle00001", name: "Runners" };
  const person = { id: INVITER, name: "Amara", username: "amara" };
  const SECRET = "5a".repeat(32);
  const STRIKE = "x150a46p72h-2";
  const GUTTER = "x400a600p50h3";
  const SEVEN = "x0a0p60h0"; // 7 pins from a full rack with no wobble
  let seq = 0;
  const still = () => ({ bowling: { wobble: () => () => 0.5, cacheKey: `quick-still-${++seq}` } });
  const ctxFor = (secret: string, id = "cquick000001") => {
    const random = matchRandom(secret);
    return { bowling: { wobble: (p: number, i: number) => random(`release:${p}:${i}`), cacheKey: matchSecretCacheKey(id, secret) } };
  };
  const quick = (over: Partial<MatchRow> = {}) => row({ gameKey: "bowling", level: "quick", ...over });

  /** Plays the whole game, `pick(turnUserId, thatPlayer'sThrowIndex)` choosing each token; answers the rows' story. */
  function playOut(m0: ReturnType<typeof quick>, pick: (turn: string, index: number) => string, ctx = still()) {
    let m = m0;
    const turns: string[] = [];
    const handsOver: boolean[] = [];
    const notices: unknown[] = [];
    const thrown: Record<string, number> = {};
    while (m.status === "ACTIVE") {
      const turn = turnUserId(m, ctx)!;
      turns.push(turn);
      const index = thrown[turn] ?? 0;
      thrown[turn] = index + 1;
      const d = decideMove(m, turn, pick(turn, index), m.moveCount, ctx);
      if (!d.ok) throw new Error(d.error);
      handsOver.push(moveHandsOver(m, turn, d, ctx));
      notices.push(matchMoveNotice(m.gameKey, turn, opponentOf(m, turn), d.finished, m.level));
      m = quick({
        ...m,
        moves: d.moves,
        moveCount: d.moveCount,
        status: d.finished ? "FINISHED" : "ACTIVE",
        winnerId: d.finished?.winnerId ?? null,
        endReason: d.finished?.endReason ?? null,
      });
    }
    return { m, turns, handsOver, notices, ctx };
  }

  it("alternates A, B, A, B, A, B from the first mover (the invitee, or an inviter who moves first), six moves in all", () => {
    const a = playOut(quick(), () => GUTTER);
    expect(a.turns).toEqual([INVITEE, INVITER, INVITEE, INVITER, INVITEE, INVITER]);
    expect(a.m).toMatchObject({ status: "FINISHED", endReason: "DRAW", winnerId: null, moveCount: 6 });
    const b = playOut(quick({ firstMoverId: INVITER }), () => GUTTER);
    expect(b.turns).toEqual([INVITER, INVITEE, INVITER, INVITEE, INVITER, INVITEE]);
    expect(b.m.moveCount).toBe(6);
  });

  it("decides on the pins added up: higher total FINAL_TALLY for its player, a perfect 30-30 and an all-gutter 0-0 are draws", () => {
    const won = playOut(quick(), (turn) => (turn === INVITEE ? STRIKE : SEVEN));
    expect(won.m).toMatchObject({ endReason: "FINAL_TALLY", winnerId: INVITEE });
    const lost = playOut(quick(), (turn) => (turn === INVITER ? STRIKE : SEVEN));
    expect(lost.m).toMatchObject({ endReason: "FINAL_TALLY", winnerId: INVITER });
    // The inviter moving first is game player 0: their strikes still take it.
    const flipped = playOut(quick({ firstMoverId: INVITER }), (turn) => (turn === INVITER ? STRIKE : SEVEN));
    expect(flipped.m).toMatchObject({ endReason: "FINAL_TALLY", winnerId: INVITER });
    expect(playOut(quick(), () => STRIKE).m).toMatchObject({ endReason: "DRAW", winnerId: null });
    expect(playOut(quick(), () => GUTTER).m).toMatchObject({ endReason: "DRAW", winnerId: null });
    // Equal totals reached differently: 10 + 7 + 0 against 0 + 7 + 10.
    const order = [STRIKE, SEVEN, GUTTER];
    const level = playOut(quick(), (turn, i) => (turn === INVITEE ? order[i] : order[2 - i]));
    expect(level.m).toMatchObject({ endReason: "DRAW", winnerId: null });
    expect(decideMove(level.m, INVITEE, GUTTER, level.m.moveCount, level.ctx)).toEqual({ ok: false, error: "finished" });
  });

  it("tells the other player after every throw (each passes the turn) with the quick-throw sentence, then how it ended", () => {
    const won = playOut(quick(), (turn) => (turn === INVITEE ? STRIKE : SEVEN));
    expect(won.handsOver).toEqual([true, true, true, true, true, true]);
    expect(won.notices.slice(0, 5)).toEqual(Array(5).fill({ kind: "game_turn_bowling_quick" }));
    // The sixth throw is the inviter's; the invitee, told about it, took the game: "yours".
    expect(won.notices[5]).toEqual({ kind: "game_over", game: "bowling", outcome: "yours" });
    const draw = playOut(quick(), () => GUTTER);
    expect(draw.notices[5]).toEqual({ kind: "game_over", game: "bowling", outcome: "draw" });
    // The full game is unchanged: the first ball of an open frame keeps the turn and tells nobody.
    const ctx = still();
    const full = row({ gameKey: "bowling" });
    const d = decideMove(full, INVITEE, SEVEN, 0, ctx);
    if (!d.ok) throw new Error(d.error);
    expect(moveHandsOver(full, INVITEE, d, ctx)).toBe(false);
    expect(matchMoveNotice("bowling", INVITEE, INVITER, null)).toEqual({ kind: "game_turn", game: "bowling" });
    expect(matchMoveNotice("bowling", INVITEE, INVITER, null, null)).toEqual({ kind: "game_turn", game: "bowling" });
    // A "quick" level means nothing to any other game's notice.
    for (const game of MATCH_GAMES.filter((g) => g !== "bowling")) {
      expect(matchMoveNotice(game, INVITEE, INVITER, null, "quick"), game).toEqual({ kind: "game_turn", game });
    }
  });

  it("refuses the wrong player, a stale board and a seventh throw, exactly as every match", () => {
    const ctx = still();
    const m = quick({ moves: SEVEN, moveCount: 1 });
    expect(turnUserId(m, ctx)).toBe(INVITER);
    expect(decideMove(m, INVITEE, SEVEN, 1, ctx)).toEqual({ ok: false, error: "not_your_turn" });
    expect(decideMove(m, INVITER, SEVEN, 0, ctx)).toEqual({ ok: false, error: "stale" });
    expect(decideMove(m, INVITER, "e2e4", 1, ctx)).toEqual({ ok: false, error: "illegal_move" });
    // A stored list longer than a quick game's six throws is no game (a full game's list would be).
    const seven = Array(7).fill(GUTTER).join(" ");
    expect(turnUserId(quick({ moves: seven, moveCount: 7 }), ctx)).toBeNull();
    expect(turnUserId(row({ gameKey: "bowling", moves: seven, moveCount: 7 }), still())).not.toBeNull();
  });

  it("reads the format from the row's own level: the same moves are a different game in the full format", () => {
    const ctx = still();
    // After one throw that leaves pins: a Quick game passes to the other player, the full game keeps the bowler.
    expect(turnUserId(quick({ moves: SEVEN, moveCount: 1 }), ctx)).toBe(INVITER);
    expect(turnUserId(row({ gameKey: "bowling", moves: SEVEN, moveCount: 1, level: null }), ctx)).toBe(INVITEE);
    // A row without the field keeps the context's level (as for Tic-Tac-Toe).
    const noField = row({ gameKey: "bowling", moves: SEVEN, moveCount: 1 });
    expect(turnUserId(noField, { ...ctx, level: "quick" })).toBe(INVITER);
  });

  it("puts the format in both players' views (bowlingFormat), never the secret; a full row says full; level stays Tic-Tac-Toe's", () => {
    const ctx = ctxFor(SECRET);
    let m = quick({ secretSeed: SECRET });
    for (const token of ["x0a0p60h0", "x10a5p70h1", "x-20a-10p50h0"]) {
      const d = decideMove(m, turnUserId(m, ctx)!, token, m.moveCount, ctx);
      if (!d.ok) throw new Error(d.error);
      m = quick({ ...m, moves: d.moves, moveCount: d.moveCount });
    }
    const mine = buildMatchView(m, INVITEE, person, space, ctx)!;
    const theirs = buildMatchView(m, INVITER, { id: INVITEE, name: "Bola", username: "bola" }, space, ctx)!;
    expect(mine.bowlingFormat).toBe("quick");
    expect(theirs.bowlingFormat).toBe("quick");
    expect(mine.bowling).toEqual(theirs.bowling);
    expect(mine.bowling!.throws.map((t) => t.player)).toEqual([1, 2, 1]);
    expect(mine.bowling!.throws.every((t) => t.before === mine.bowling!.standing)).toBe(true);
    expect(mine.level).toBeNull();
    for (const v of [mine, theirs]) {
      const json = JSON.stringify(v);
      expect(json).not.toContain(SECRET);
      expect(json).not.toMatch(/secret|cacheKey|wobble/i);
    }
    // An invite already says it (the invitee sees the format before answering).
    const invited = buildMatchView(quick({ status: "INVITED", respondedAt: null }), INVITEE, person, space, still())!;
    expect(invited).toMatchObject({ bowlingFormat: "quick", status: "INVITED" });
    // A full (no level) Bowling row says "full"; every other game's view has no format key at all.
    expect(buildMatchView(row({ gameKey: "bowling", level: null }), INVITEE, person, space, still())!.bowlingFormat).toBe("full");
    expect(buildMatchView(row({ gameKey: "bowling" }), INVITEE, person, space, still())!.bowlingFormat).toBe("full");
    for (const game of MATCH_GAMES.filter((g) => g !== "bowling" && g !== "wordTiles")) {
      expect(buildMatchView(row({ gameKey: game, level: "quick" }), INVITEE, person, space), game).not.toHaveProperty("bowlingFormat");
    }
  });

  it("leaves Tic-Tac-Toe's board and old-tab guard alone (a 'quick' level is no Tic-Tac-Toe level), and the move cap unchanged", () => {
    expect(matchLevelOf("quick")).toBeNull();
    expect(tttVariantOf("quick")).toEqual(TTT_MATCH_VARIANT);
    expect(moveLevelStale({ gameKey: "bowling", level: "quick" }, undefined)).toBe(false);
    expect(moveLevelStale({ gameKey: "bowling", level: "quick" }, "expert")).toBe(false);
    expect(MATCH_MAX_MOVES).toBe(600);
  });
});
