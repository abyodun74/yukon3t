import { describe, expect, it } from "vitest";
import { Position, findLegalMove, moveToUci } from "@/lib/games/chess/engine";
import {
  CHESS_MAX_PLIES,
  chessStatus,
  insufficientMaterial,
  moveToSan,
  newChessGame,
  parseUciList,
  playUci,
  positionKey,
  replayChess,
} from "@/lib/games/chess/rules";
import { seededRandom } from "@/lib/games/seeded";

// Rules edge cases on top of perft: pins, en passant (incl. the discovered-check case), castling through / out of /
// into check and losing its rights, promotion (to all four pieces, never a bare pawn move to the last rank), SAN,
// checkmate, stalemate, insufficient material, the fifty-move rule, threefold repetition, and a random-play fuzz whose
// replay always equals the live game.

const legal = (fen: string) => Position.fromFen(fen)!.legalMoves().map(moveToUci).sort();
const status = (fen: string) => {
  const pos = Position.fromFen(fen)!;
  const key = positionKey(pos);
  return chessStatus(pos, new Map([[key, 1]]), key);
};

describe("legal moves", () => {
  it("never moves a pinned piece off its line", () => {
    const moves = legal("4k3/8/8/8/4r3/8/4N3/4K3 w - - 0 1");
    expect(moves.some((m) => m.startsWith("e2"))).toBe(false);
    // A pinned rook may still slide along the pin.
    const rook = legal("4k3/8/8/8/4r3/8/4R3/4K3 w - - 0 1");
    expect(rook).toEqual(expect.arrayContaining(["e2e3", "e2e4"]));
    expect(rook).not.toContain("e2d2");
  });

  it("allows en passant only right after the double step", () => {
    expect(legal("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1")).toContain("e5d6");
    expect(legal("4k3/8/8/3pP3/8/8/8/4K3 w - - 0 1")).not.toContain("e5d6");
    const game = replayChess(["e2e4", "a7a6", "e4e5", "d7d5"])!;
    expect(game.position.legalMoves().map(moveToUci)).toContain("e5d6");
    playUci(game, "e5d6");
    expect(game.position.fen().split(" ")[0]).toBe("rnbqkbnr/1pp1pppp/p2P4/8/8/8/PPPP1PPP/RNBQKBNR");
    expect(game.moves.at(-1)?.captured).toBe(1);
    const later = replayChess(["e2e4", "a7a6", "e4e5", "d7d5", "g1f3", "a6a5"])!;
    expect(later.position.legalMoves().map(moveToUci)).not.toContain("e5d6");
  });

  it("refuses an en passant capture that uncovers a check on the king's rank", () => {
    expect(legal("8/8/8/K2pP2r/8/8/8/7k w - d6 0 1")).not.toContain("e5d6");
  });

  it("castles only when not in check, not through or into an attacked square, with the way clear", () => {
    expect(legal("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")).toEqual(expect.arrayContaining(["e1g1", "e1c1"]));
    expect(legal("4k3/8/8/4r3/8/8/8/R3K2R w KQ - 0 1")).not.toEqual(expect.arrayContaining(["e1g1"]));
    expect(legal("4k3/8/8/4r3/8/8/8/R3K2R w KQ - 0 1")).not.toContain("e1c1");
    expect(legal("4k3/8/8/5r2/8/8/8/R3K2R w KQ - 0 1")).not.toContain("e1g1"); // through f1
    expect(legal("4k3/8/8/6r1/8/8/8/R3K2R w KQ - 0 1")).not.toContain("e1g1"); // into g1
    expect(legal("4k3/8/8/6r1/8/8/8/R3K2R w KQ - 0 1")).toContain("e1c1");
    expect(legal("4k3/8/8/1r6/8/8/8/R3K2R w KQ - 0 1")).toContain("e1c1"); // b1 attacked is fine
    expect(legal("4k3/8/8/8/8/8/8/RN2K2R w KQ - 0 1")).not.toContain("e1c1"); // b1 occupied
  });

  it("loses castling rights when the king or a rook moves, or a rook is captured at home", () => {
    const castlingOf = (moves: string[]) => replayChess(moves)!.position.fen().split(" ")[2];
    expect(castlingOf(["e2e4", "e7e5", "e1e2"])).toBe("kq");
    expect(castlingOf(["h2h4", "a7a5", "h1h3"])).toBe("Qkq");
    expect(castlingOf(["a2a4", "h7h5", "a1a3", "h8h6"])).toBe("Kq");
    // The king returning home doesn't bring them back.
    expect(castlingOf(["e2e4", "e7e5", "e1e2", "e8e7", "e2e1", "e7e8"])).toBe("-");
    // A rook captured on its home square takes the other side's right with it.
    expect(castlingOf(["g2g3", "b7b6", "f1g2", "a7a6", "g2a8"])).toBe("KQk");
    // After castling, the rook really moved.
    const castled = replayChess(["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "e1g1"])!;
    expect(castled.position.fen().split(" ")[0]).toBe("r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1");
    expect(castled.moves.at(-1)?.san).toBe("O-O");
  });

  it("promotes to queen, rook, bishop or knight, and never leaves a pawn on the last rank", () => {
    const moves = legal("8/P7/8/8/8/8/8/k6K w - - 0 1");
    expect(moves).toEqual(expect.arrayContaining(["a7a8q", "a7a8r", "a7a8b", "a7a8n"]));
    expect(moves).not.toContain("a7a8");
    const pos = Position.fromFen("8/P7/8/8/8/8/8/k6K w - - 0 1")!;
    expect(findLegalMove(pos, "a7a8")).toBeNull();
    expect(moveToSan(pos, findLegalMove(pos, "a7a8q")!)).toBe("a8=Q+");
    expect(moveToSan(pos, findLegalMove(pos, "a7a8n")!)).toBe("a8=N");
    // A capture that promotes.
    const capture = Position.fromFen("1r5k/P7/8/8/8/8/8/K7 w - - 0 1")!;
    expect(moveToSan(capture, findLegalMove(capture, "a7b8q")!)).toBe("axb8=Q+");
  });
});

describe("notation", () => {
  it("writes SAN with disambiguation, captures, checks and mates", () => {
    const rooks = Position.fromFen("7k/8/8/8/8/8/8/R4R1K w - - 0 1")!;
    expect(moveToSan(rooks, findLegalMove(rooks, "a1d1")!)).toBe("Rad1");
    expect(moveToSan(rooks, findLegalMove(rooks, "f1d1")!)).toBe("Rfd1");
    const file = Position.fromFen("7k/8/8/R7/8/8/8/R6K w - - 0 1")!;
    expect(moveToSan(file, findLegalMove(file, "a1a3")!)).toBe("R1a3");
    expect(moveToSan(file, findLegalMove(file, "a5a3")!)).toBe("R5a3");
    const game = replayChess(["f2f3", "e7e5", "g2g4", "d8h4"])!;
    expect(game.moves.map((m) => m.san)).toEqual(["f3", "e5", "g4", "Qh4#"]);
    const capture = replayChess(["e2e4", "d7d5", "e4d5"])!;
    expect(capture.moves.at(-1)?.san).toBe("exd5");
  });

  it("parses and refuses move lists", () => {
    expect(parseUciList("")).toEqual([]);
    expect(parseUciList("e2e4 e7e5 a7a8q")).toEqual(["e2e4", "e7e5", "a7a8q"]);
    for (const bad of ["e2e4  e7e5", " e2e4", "e2e9", "e2e4,e7e5", "e7e8k", "E2E4"]) expect(parseUciList(bad)).toBeNull();
  });
});

describe("how a game ends", () => {
  it("knows checkmate and who took the game", () => {
    const game = replayChess(["f2f3", "e7e5", "g2g4", "d8h4"])!;
    expect(game.status).toEqual({ over: true, end: "checkmate", winner: 1, check: true });
    expect(playUci(game, "a2a3")).toBeNull(); // nothing after the end
    expect(replayChess(["f2f3", "e7e5", "g2g4", "d8h4", "a2a3"])).toBeNull();
  });

  it("knows stalemate", () => {
    expect(status("k7/2Q5/8/8/8/8/8/7K b - - 0 1")).toEqual({ over: true, end: "stalemate", winner: null, check: false });
  });

  it("knows insufficient material", () => {
    for (const fen of [
      "k7/8/8/8/8/8/8/7K w - - 0 1",
      "k7/8/8/8/8/8/8/6BK w - - 0 1",
      "k7/8/8/8/8/8/8/6NK w - - 0 1",
      "k7/8/8/8/8/8/1b6/6BK w - - 0 1", // bishops on dark squares only (b2, g1)
    ]) {
      expect(insufficientMaterial(Position.fromFen(fen)!), fen).toBe(true);
      expect(status(fen), fen).toMatchObject({ over: true, end: "insufficient", winner: null });
    }
    for (const fen of [
      "k7/8/8/8/8/8/2b5/6BK w - - 0 1", // opposite colours: a mate exists
      "k7/8/8/8/8/8/8/5NNK w - - 0 1",
      "k7/8/8/8/8/8/P7/7K w - - 0 1",
      "k7/8/8/8/8/8/8/6RK w - - 0 1",
    ]) {
      expect(insufficientMaterial(Position.fromFen(fen)!), fen).toBe(false);
    }
  });

  it("applies the fifty-move rule, but a mate on that move is still a mate", () => {
    expect(status("k7/8/8/8/8/8/8/R6K b - - 100 80")).toMatchObject({ over: true, end: "fifty" });
    expect(status("k7/8/8/8/8/8/8/R6K b - - 99 80")).toEqual({ over: false, check: true });
    expect(status("k7/1Q6/1K6/8/8/8/8/8 b - - 100 80")).toMatchObject({ end: "checkmate", winner: 0 });
  });

  it("draws on the third repetition of a position, not the second", () => {
    const dance = ["g1f3", "g8f6", "f3g1", "f6g8"];
    expect(replayChess(dance)!.status.over).toBe(false);
    const game = replayChess([...dance, ...dance])!;
    expect(game.status).toMatchObject({ over: true, end: "repetition", winner: null });
  });

  it("counts an en passant square only when the capture is really there", () => {
    const withCapture = Position.fromFen("4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1")!;
    expect(positionKey(withCapture)).toMatch(/ d6$/);
    const without = Position.fromFen("4k3/8/8/3p4/8/8/4P3/4K3 w - d6 0 1")!;
    expect(positionKey(without)).toMatch(/ -$/);
  });

  it("caps a game's length", () => {
    expect(replayChess(Array.from({ length: CHESS_MAX_PLIES + 1 }, () => "e2e4"))).toBeNull();
  });
});

describe("random-play fuzz", () => {
  it("replays every game to exactly the live game", { timeout: 60_000 }, () => {
    let finished = 0;
    for (let g = 0; g < 60; g++) {
      const random = seededRandom(9000 + g);
      const live = newChessGame();
      while (!live.status.over && live.moves.length < 300) {
        const moves = live.position.legalMoves();
        expect(moves.length).toBeGreaterThan(0);
        expect(playUci(live, moveToUci(moves[Math.floor(random() * moves.length)]))).not.toBeNull();
      }
      if (live.status.over) finished++;
      const replay = replayChess(live.moves.map((m) => m.uci))!;
      expect(replay.position.fen()).toBe(live.position.fen());
      expect(replay.status).toEqual(live.status);
      expect(replay.moves.map((m) => m.san)).toEqual(live.moves.map((m) => m.san));
      expect(replay.captured).toEqual(live.captured);
      // A position built from the FEN plays the same moves.
      expect(Position.fromFen(live.position.fen())!.legalMoves().map(moveToUci).sort()).toEqual(
        live.position.legalMoves().map(moveToUci).sort(),
      );
    }
    expect(finished).toBeGreaterThan(10);
  });
});
