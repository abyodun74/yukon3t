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
  matchUserOf,
  opponentOf,
  playAgainAllowed,
  playAgainFirstMover,
  playAgainView,
  seenWriteDue,
  shouldPushTurn,
  replayCueMatch,
  turnUserId,
  type MatchEnd,
  type MatchGame,
  type MatchRow,
} from "@/lib/games/matches";
import { chooseCueBotShot } from "@/lib/games/cue/bot";
import { formatShot } from "@/lib/games/cue/shot";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { newWordTilesMatchSecret, wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { replayWordTilesMatch } from "@/lib/games/word-tiles/match";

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
      ["game", "id", "inviteExpiresAt", "moveCount", "moves", "opponent", "playAgain", "result", "series", "space", "status", "turn", "updatedAt", "you", "youInvited"].sort(),
    );
    expect(view.series).toBeNull();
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
