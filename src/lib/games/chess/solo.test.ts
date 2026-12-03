import { describe, expect, it } from "vitest";
import { chooseBotMove, CHESS_BOT_VERSION } from "@/lib/games/chess/bot";
import { moveToUci } from "@/lib/games/chess/engine";
import { newChessGame, type ChessGame } from "@/lib/games/chess/rules";
import {
  CHESS_SOLO_MAX_PLAYER_MOVES,
  isClearedChessGame,
  replaySoloChess,
  restoreSoloChess,
  soloComputerMove,
  soloOutcome,
  soloPlayerMove,
  soloPlayerMoves,
} from "@/lib/games/chess/solo";
import { createChessSaveStore, parseSavedChessGames, restoreChessGame, withChessGame } from "@/lib/games/chess/saved";
import { dealSeed } from "@/lib/games/deals";
import { savedGameKey, clearSavedGamesForUser, type StorageLike } from "@/lib/games/device-save";
import type { GameDifficulty } from "@/lib/games/progress";

// Solo chess against the computer: the player (White) moves first, the computer answers from the deal's seed; the
// server's replay of the player's moves alone gives back exactly the live game (so a clear can be checked), a
// checkmate by the player is a clear and nothing else is, any illegal or extra move is refused, and the game length
// is capped. Plus the device save: restored by replaying, dropped when tampered, stale, of another computer version or
// lost.

/** A live solo game in which the "player" is itself a computer of `playerLevel` (with its own seed). */
function liveGame(level: GameDifficulty, seed: number, playerLevel: GameDifficulty, playerSeed: number): ChessGame {
  const game = newChessGame();
  while (!game.status.over && soloPlayerMoves(game).length < CHESS_SOLO_MAX_PLAYER_MOVES) {
    const choice = chooseBotMove(game.position, playerLevel, playerSeed, game.moves.length)!;
    expect(soloPlayerMove(game, moveToUci(choice.move))).toBe(true);
    if (!game.status.over) expect(soloComputerMove(game, level, seed)).not.toBeNull();
  }
  return game;
}

describe("solo chess", () => {
  it("replays the player's moves to exactly the live game, and a checkmate by the player clears it", { timeout: 60_000 }, () => {
    const seed = dealSeed("chess", "b01");
    const game = liveGame("beginner", seed, "intermediate", 77);
    expect(soloOutcome(game)).toBe("cleared");
    const players = soloPlayerMoves(game);
    const replay = replaySoloChess("beginner", seed, players)!;
    expect(replay.moves.map((m) => m.uci)).toEqual(game.moves.map((m) => m.uci));
    expect(isClearedChessGame("beginner", seed, players)).toBe(true);
    // Another deal (seed) or another level plays other answers: the same moves don't make the same game.
    expect(isClearedChessGame("beginner", dealSeed("chess", "b02"), players)).toBe(false);
    expect(isClearedChessGame("intermediate", seed, players)).toBe(false);
  });

  it("refuses an illegal move, a move after the end, an unfinished game and too many moves", { timeout: 60_000 }, () => {
    const seed = dealSeed("chess", "b03");
    const game = liveGame("beginner", seed, "intermediate", 78);
    const players = soloPlayerMoves(game);
    expect(isClearedChessGame("beginner", seed, players.slice(0, -1))).toBe(false);
    expect(replaySoloChess("beginner", seed, [...players, "a2a3"])).toBeNull();
    expect(replaySoloChess("beginner", seed, ["e2e5"])).toBeNull();
    expect(replaySoloChess("beginner", seed, ["e7e5"])).toBeNull(); // the computer's piece
    expect(replaySoloChess("beginner", seed, Array.from({ length: CHESS_SOLO_MAX_PLAYER_MOVES + 1 }, () => "g1f3"))).toBeNull();
  });

  it("is not a clear when the computer checkmates the player", { timeout: 60_000 }, () => {
    const seed = dealSeed("chess", "e01");
    const game = liveGame("expert", seed, "beginner", 5);
    expect(soloOutcome(game)).toBe("computer");
    expect(isClearedChessGame("expert", seed, soloPlayerMoves(game))).toBe(false);
  });

  it("restores a full move list by the rules alone", { timeout: 60_000 }, () => {
    const game = liveGame("beginner", dealSeed("chess", "b04"), "intermediate", 79);
    const restored = restoreSoloChess(game.moves.map((m) => m.uci))!;
    expect(restored.position.fen()).toBe(game.position.fen());
    expect(restoreSoloChess(["e2e4", "e7e5", "e1e3"])).toBeNull();
  });
});

function memoryStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

describe("saved solo chess games", () => {
  const now = 1_800_000_000_000;
  const base = { dealId: "b05", ticket: "t", receivedAt: now - 1000, bot: CHESS_BOT_VERSION, moves: "e2e4 e7e5" };

  it("restores a game that replays, and drops anything else", () => {
    expect(restoreChessGame(base, "beginner", now)?.game.moves).toHaveLength(2);
    expect(restoreChessGame({ ...base, moves: "e2e4 e7e6 e1e3" }, "beginner", now)).toBeNull();
    expect(restoreChessGame({ ...base, moves: "" }, "beginner", now)).toBeNull();
    expect(restoreChessGame({ ...base, dealId: "i05" }, "beginner", now)).toBeNull(); // another level's deal
    expect(restoreChessGame({ ...base, bot: CHESS_BOT_VERSION + 1 }, "beginner", now)).toBeNull();
    expect(restoreChessGame({ ...base, receivedAt: now - 8 * 24 * 3600 * 1000 }, "beginner", now)).toBeNull();
    expect(restoreChessGame({ ...base, ticket: "" }, "beginner", now)).toBeNull();
    // A lost game is not kept; a game the player won is (until the server has checked it).
    expect(restoreChessGame({ ...base, moves: "f2f3 e7e5 g2g4 d8h4" }, "beginner", now)).toBeNull();
    expect(restoreChessGame({ ...base, moves: "e2e4 f7f6 d2d4 g7g5 d1h5" }, "beginner", now)?.game.status.over).toBe(true);
  });

  it("stores one game per level per person and forgets them on sign-out", () => {
    const storage = memoryStorage();
    const store = createChessSaveStore(() => storage);
    const key = savedGameKey("chess", "user1");
    expect(key).toBe("yukon3t.games.chess.v1:user1");
    store.write(key, withChessGame(null, "beginner", { ...base, receivedAt: Date.now() }));
    const read = store.read(key)!;
    expect(read.levels.beginner?.moves).toBe("e2e4 e7e5");
    expect(parseSavedChessGames("not json")).toBeNull();
    clearSavedGamesForUser("user1", () => storage);
    expect(storage.data.has(key)).toBe(false);
  });
});
