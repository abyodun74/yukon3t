import { describe, expect, it } from "vitest";
import {
  MATCH_IDLE_TTL_MS,
  MATCH_TURN_PUSH_AWAY_MS,
  buildMatchView,
  decideMove,
  isOpenStatus,
  lapsedTransition,
  matchPairKey,
  matchPlayerOf,
  matchUserOf,
  opponentOf,
  seenWriteDue,
  shouldPushTurn,
  turnUserId,
  type MatchRow,
} from "@/lib/games/matches";

// Shared match rules: who has which disc (the invitee moves first), the pair key, lapses (expired invites, abandoned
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

  it("carries nothing but this match: no totals, ratings or records", () => {
    const view = buildMatchView(row(), INVITEE, person, space)!;
    expect(Object.keys(view).sort()).toEqual(
      ["game", "id", "inviteExpiresAt", "moveCount", "moves", "opponent", "result", "space", "status", "turn", "updatedAt", "you", "youInvited"].sort(),
    );
  });
});
