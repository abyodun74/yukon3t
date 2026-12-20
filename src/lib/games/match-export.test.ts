import { beforeEach, describe, expect, it, vi } from "vitest";

// The "gameMatches" part of Export my data: exact select, the other player named only while active and not blocked or
// a locked hidden-chat peer, hidden-peer matches left out of the query, this game's result from the reader's side, and
// the reader's side from the first mover (firstMoverId; null = the invitee, as on every row made before the column).

const ME = "cme000000001";
const findMany = vi.fn();
let blocked = new Set<string>();

vi.mock("@/lib/prisma", () => ({ prisma: { gameMatch: { findMany: (args: unknown) => findMany(args) } } }));
vi.mock("@/lib/blocks", () => ({ getBlockedEitherWayIds: async () => blocked }));

const { loadGameMatchExport, GAME_MATCH_EXPORT_LIMIT } = await import("@/lib/games/match-export");

const person = (id: string, status = "ACTIVE") => ({ id, name: `N ${id}`, username: `u${id}`, status });
const row = (over: Record<string, unknown>) => ({
  id: "cm1",
  gameKey: "fourInARow",
  spaceKind: "CIRCLE",
  circleId: "ccircle1",
  collabId: null,
  inviterId: ME,
  inviteeId: "cother1",
  firstMoverId: null,
  level: null,
  rematchOfId: null,
  seriesGame: null,
  seriesId: null,
  status: "FINISHED",
  moves: "0616263",
  winnerId: "cother1",
  endReason: "FOUR_IN_A_ROW",
  createdAt: new Date("2026-12-01"),
  respondedAt: new Date("2026-12-01"),
  finishedAt: new Date("2026-12-02"),
  inviter: person(ME),
  invitee: person("cother1"),
  ...over,
});

beforeEach(() => {
  findMany.mockReset();
  blocked = new Set();
});

describe("game match export", () => {
  it("lists the reader's matches with this game's result from their side", async () => {
    findMany.mockResolvedValue([row({}), row({ id: "cm2", inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), winnerId: ME })]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.truncated).toBe(false);
    expect(out.items[0]).toMatchObject({ youInvited: true, yourDisc: "second", thisGame: "theirs", otherPlayer: { name: "N cother1" } });
    expect(out.items[1]).toMatchObject({ youInvited: false, yourDisc: "first", thisGame: "yours", space: { kind: "CIRCLE", id: "ccircle1" } });
    const args = findMany.mock.calls[0][0];
    expect(args.take).toBe(GAME_MATCH_EXPORT_LIMIT + 1);
    expect(JSON.stringify(args.select.inviter)).toBe(JSON.stringify({ select: { id: true, name: true, username: true, status: true } }));
  });

  it("exports Tic-Tac-Toe matches with the reader's mark (the invitee is X) and the squares", async () => {
    findMany.mockResolvedValue([
      row({ gameKey: "ticTacToe", moves: "afbgchd", endReason: "FOUR_IN_A_ROW" }),
      row({ id: "cm2", gameKey: "ticTacToe", inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), moves: "m" }),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items[0]).toMatchObject({ game: "ticTacToe", yourMark: "O", moves: "afbgchd", endReason: "FOUR_IN_A_ROW" });
    expect(out.items[1]).toMatchObject({ game: "ticTacToe", yourMark: "X", yourColor: null });
  });

  it("exports chess matches with the game, the reader's colour (the invitee has White) and the UCI moves", async () => {
    const moves = "f2f3 e7e5 g2g4 d8h4";
    findMany.mockResolvedValue([
      row({ gameKey: "chess", moves, endReason: "CHECKMATE" }),
      row({ id: "cm2", gameKey: "chess", inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), moves, endReason: "CHECKMATE", winnerId: "cother2" }),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items[0]).toMatchObject({ game: "chess", yourColor: "black", moves, endReason: "CHECKMATE", thisGame: "theirs" });
    expect(out.items[1]).toMatchObject({ game: "chess", yourColor: "white", thisGame: "theirs" });
  });

  it("derives every game's side from the first mover: null or the invitee as before, the inviter flips it", async () => {
    const games = ["fourInARow", "chess", "pool", "snooker", "wordTiles", "ticTacToe"];
    const side = (youFirst: boolean, game: string) => ({
      game,
      yourDisc: youFirst ? "first" : "second",
      yourColor: game === "chess" ? (youFirst ? "white" : "black") : null,
      youBreak: game === "pool" || game === "snooker" ? youFirst : null,
      youMoveFirst: game === "wordTiles" ? youFirst : null,
      yourMark: game === "ticTacToe" ? (youFirst ? "X" : "O") : null,
    });
    for (const game of games) {
      const moves = game === "wordTiles" ? "-" : "";
      findMany.mockResolvedValue([
        // I invited; the invitee moves first (null, or set to them).
        row({ gameKey: game, moves, firstMoverId: null }),
        row({ id: "cm2", gameKey: game, moves, firstMoverId: "cother1" }),
        // I invited and move first.
        row({ id: "cm3", gameKey: game, moves, firstMoverId: ME }),
        // I was invited; I move first (null, or set to me), or the inviter does.
        row({ id: "cm4", gameKey: game, moves, inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), firstMoverId: null }),
        row({ id: "cm5", gameKey: game, moves, inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), firstMoverId: ME }),
        row({ id: "cm6", gameKey: game, moves, inviterId: "cother2", inviteeId: ME, inviter: person("cother2"), invitee: person(ME), firstMoverId: "cother2" }),
      ]);
      const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
      expect(out.items.map((i) => i.youInvited), game).toEqual([true, true, true, false, false, false]);
      for (const [i, youFirst] of [false, false, true, true, true, false].entries()) {
        expect(out.items[i], `${game} ${i}`).toMatchObject(side(youFirst, game));
      }
      expect(Object.keys(out.items[0]), game).not.toContain("firstMoverId");
    }
    expect(findMany.mock.calls[0][0].select).toMatchObject({ inviterId: true, inviteeId: true, firstMoverId: true });
    expect(findMany.mock.calls[0][0].select.secretSeed).toBeUndefined();
  });

  it("exports a Tic-Tac-Toe game's level (its board) as stored, and null for one made before levels (Phase E)", async () => {
    findMany.mockResolvedValue([
      row({ id: "ct3", gameKey: "ticTacToe", moves: "adbec", level: "beginner" }),
      row({ id: "ct2", gameKey: "ticTacToe", moves: "p", level: "intermediate" }),
      row({ id: "ct1", gameKey: "ticTacToe", moves: "y", level: null }),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items.map((i) => [i.id, i.level, i.moves])).toEqual([
      ["ct3", "beginner", "adbec"],
      ["ct2", "intermediate", "p"],
      ["ct1", null, "y"],
    ]);
  });

  it("exports the level and, for a Play again game, which game it followed; still never the secret", async () => {
    findMany.mockResolvedValue([
      row({ id: "cm2", gameKey: "wordTiles", moves: "-", level: "expert", rematchOfId: "cm1", secretSeed: "f".repeat(64) }),
      row({}),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items[0]).toMatchObject({ id: "cm2", level: "expert", playAgainOf: "cm1" });
    expect(out.items[1]).toMatchObject({ id: "cm1", level: null, playAgainOf: null });
    const select = findMany.mock.calls[0][0].select;
    expect(select).toMatchObject({ level: true, rematchOfId: true });
    expect(select.secretSeed).toBeUndefined();
    expect(Object.keys(select).sort()).toEqual(
      [
        "id",
        "gameKey",
        "spaceKind",
        "circleId",
        "collabId",
        "inviterId",
        "inviteeId",
        "firstMoverId",
        "level",
        "rematchOfId",
        "seriesGame",
        "seriesId",
        "status",
        "moves",
        "winnerId",
        "endReason",
        "createdAt",
        "respondedAt",
        "finishedAt",
        "inviter",
        "invitee",
      ].sort(),
    );
    // Only the play-again and best-of-three keys (and Bowling online's youBowlFirst) were added to each exported game;
    // nothing carries the secret.
    expect(Object.keys(out.items[0])).toEqual([
      "id",
      "game",
      "space",
      "youInvited",
      "otherPlayer",
      "yourDisc",
      "yourColor",
      "youBreak",
      "youMoveFirst",
      "yourMark",
      "youBowlFirst",
      "level",
      "bowlingFormat",
      "playAgainOf",
      "seriesGame",
      "seriesFirstGame",
      "status",
      "moves",
      "endReason",
      "thisGame",
      "invitedAt",
      "answeredAt",
      "endedAt",
    ]);
    expect(JSON.stringify(out)).not.toContain("f".repeat(64));
  });

  it("exports Bowling matches (Bowling online) with who bowled first and the throws as aimed, never the secret", async () => {
    const aimed = "x0a0p70h1 x-40a20p65h0 x10a-5p80h-1";
    findMany.mockResolvedValue([
      row({ id: "cb1", gameKey: "bowling", moves: aimed, status: "ACTIVE", winnerId: null, endReason: null, secretSeed: "e".repeat(64) }),
      row({ id: "cb2", gameKey: "bowling", moves: "", firstMoverId: ME, status: "FINISHED", winnerId: null, endReason: "DRAW" }),
      row({}),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items[0]).toMatchObject({ game: "bowling", youBowlFirst: false, yourDisc: "second", moves: aimed, thisGame: null });
    expect(out.items[1]).toMatchObject({ game: "bowling", youBowlFirst: true, yourDisc: "first", endReason: "DRAW", thisGame: "no_result_or_draw" });
    expect(out.items[2]).toMatchObject({ youBowlFirst: null, youMoveFirst: null, yourMark: null });
    // Bowling online: Quick game. Both of these are full games (no level).
    expect(out.items.map((i) => [i.bowlingFormat, i.level])).toEqual([
      ["full", null],
      ["full", null],
      [null, null],
    ]);
    expect(findMany.mock.calls[0][0].select).not.toHaveProperty("secretSeed");
    expect(JSON.stringify(out)).not.toContain("e".repeat(64));
    expect(JSON.stringify(out)).not.toMatch(/secret|released|wobble/i);
  });

  it("exports a best of three's game number and its first game (Phase D); a single game has neither", async () => {
    findMany.mockResolvedValue([
      row({ id: "cm3", seriesGame: 2, seriesId: "cm1", rematchOfId: "cm1" }),
      row({ id: "cm1", seriesGame: 1, seriesId: null }),
      row({ id: "cm0" }),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items.map((i) => [i.id, i.seriesGame, i.seriesFirstGame, i.playAgainOf])).toEqual([
      ["cm3", 2, "cm1", "cm1"],
      ["cm1", 1, null, null],
      ["cm0", null, null, null],
    ]);
    expect(findMany.mock.calls[0][0].select).toMatchObject({ seriesGame: true, seriesId: true });
    // Nothing tallied is exported: the tally is worked out from the games themselves.
    expect(JSON.stringify(out)).not.toMatch(/tally|taken|score/i);
  });

  it("exports a game between two connections (Phase C) with space kind CONNECTION and no id", async () => {
    findMany.mockResolvedValue([
      row({ id: "cm2", spaceKind: "CONNECTION", circleId: null, collabId: null }),
      row({ id: "cm3", spaceKind: "COLLAB", circleId: null, collabId: "ccollab1" }),
      row({}),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items.map((i) => i.space)).toEqual([
      { kind: "CONNECTION", id: null },
      { kind: "COLLAB", id: "ccollab1" },
      { kind: "CIRCLE", id: "ccircle1" },
    ]);
    expect(out.items[0]).toMatchObject({ otherPlayer: { name: "N cother1" }, thisGame: "theirs" });
  });

  it("names nobody blocked or inactive, and leaves hidden peers out of the query", async () => {
    blocked = new Set(["cother1"]);
    findMany.mockResolvedValue([row({}), row({ id: "cm3", invitee: person("cgone", "DEACTIVATED") })]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: ["chidden1"] });
    expect(out.items.map((i) => i.otherPlayer)).toEqual(["not_shown", "not_shown"]);
    expect(findMany.mock.calls[0][0].where).toEqual({
      // Word Tiles group games (3-4 players) have their own part of the export (loadGroupMatchExport).
      isGroup: false,
      OR: [
        { inviterId: ME, inviteeId: { notIn: ["chidden1"] } },
        { inviteeId: ME, inviterId: { notIn: ["chidden1"] } },
      ],
    });
  });
});

describe("game match export: Bowling Quick game", () => {
  it("exports a Bowling game's format (quick or full) and no level for it; every other game keeps its level and no format", async () => {
    findMany.mockResolvedValue([
      row({ id: "cq1", gameKey: "bowling", moves: "x0a0p60h0", level: "quick", secretSeed: "a".repeat(64) }),
      row({ id: "cq2", gameKey: "bowling", moves: "", level: null }),
      row({ id: "cq3", gameKey: "ticTacToe", moves: "a", level: "beginner" }),
      row({ id: "cq4", gameKey: "fourInARow", moves: "3", level: null }),
    ]);
    const out = await loadGameMatchExport(ME, { conversationIds: [], peerIds: [] });
    expect(out.items.map((i) => [i.id, i.bowlingFormat, i.level])).toEqual([
      ["cq1", "quick", null],
      ["cq2", "full", null],
      ["cq3", null, "beginner"],
      ["cq4", null, null],
    ]);
    expect(JSON.stringify(out)).not.toContain("a".repeat(64));
    expect(findMany.mock.calls.at(-1)![0].select).not.toHaveProperty("secretSeed");
  });
});
