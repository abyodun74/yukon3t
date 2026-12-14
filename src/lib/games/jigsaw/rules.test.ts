import { describe, expect, it } from "vitest";
import { DEALS_PER_LEVEL, dealSeed } from "@/lib/games/deals";
import { puzzleIdFor } from "@/lib/games/progress";
import { seededRandom } from "@/lib/games/seeded";
import {
  JIGSAW_ALPHABET,
  JIGSAW_LEVELS,
  JIGSAW_MAX_PIECES,
  JIGSAW_MAX_PLACEMENTS,
  formatPlacements,
  isCompletedJigsaw,
  isCornerSlot,
  isEdgeSlot,
  isPiecePlaced,
  jigsawDeal,
  newJigsawState,
  parsePlacements,
  pieceCount,
  pieceSides,
  placePiece,
  replayJigsaw,
  type JigsawDeal,
  type Placement,
} from "@/lib/games/jigsaw/rules";

const LEVELS = ["beginner", "intermediate", "expert"] as const;

/** A game that tries random pieces in random empty spaces until the picture is done. */
function randomGame(deal: JigsawDeal, pickSeed: number): Placement[] {
  const random = seededRandom(pickSeed);
  let state = newJigsawState(deal);
  const n = deal.slotOfPiece.length;
  while (!state.done) {
    const pieces = Array.from({ length: n }, (_, i) => i).filter((p) => !isPiecePlaced(state, deal, p));
    const piece = pieces[Math.floor(random() * pieces.length)];
    // Half the time the right space, else any empty space.
    const empty = state.pieceAt.flatMap((p, slot) => (p === -1 ? [slot] : []));
    const slot = random() < 0.5 ? deal.slotOfPiece[piece] : empty[Math.floor(random() * empty.length)];
    state = placePiece(state, deal, piece, slot)!.state;
  }
  return [...state.placements];
}

describe("Jigsaw levels", () => {
  it("are 3x3, 4x5 and 6x8, and the alphabet covers the biggest", () => {
    expect(JIGSAW_LEVELS).toEqual({ beginner: { cols: 3, rows: 3 }, intermediate: { cols: 4, rows: 5 }, expert: { cols: 6, rows: 8 } });
    expect(pieceCount("beginner")).toBe(9);
    expect(pieceCount("intermediate")).toBe(20);
    expect(pieceCount("expert")).toBe(JIGSAW_MAX_PIECES);
    expect(JIGSAW_ALPHABET.length).toBeGreaterThanOrEqual(JIGSAW_MAX_PIECES);
    expect(new Set(JIGSAW_ALPHABET).size).toBe(JIGSAW_ALPHABET.length);
  });
});

describe("Jigsaw deals", () => {
  it("are a full shuffle with no piece numbered as its own space, the same every time, for all 297 deals", () => {
    for (const level of LEVELS) {
      for (let d = 1; d <= DEALS_PER_LEVEL; d++) {
        const seed = dealSeed("jigsaw", puzzleIdFor(level, d));
        const deal = jigsawDeal(level, seed);
        const n = pieceCount(level);
        expect([...deal.slotOfPiece].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
        expect(deal.slotOfPiece.some((slot, piece) => slot === piece)).toBe(false);
        expect(jigsawDeal(level, seed)).toEqual(deal);
        expect(deal.across).toHaveLength(deal.rows * (deal.cols - 1));
        expect(deal.down).toHaveLength((deal.rows - 1) * deal.cols);
      }
    }
  });

  it("differ between deals", () => {
    const a = jigsawDeal("expert", dealSeed("jigsaw", "e01"));
    const b = jigsawDeal("expert", dealSeed("jigsaw", "e02"));
    expect(a.slotOfPiece).not.toEqual(b.slotOfPiece);
  });

  it("cut pieces that interlock: a tab meets a notch on every inner edge, and the outer edge is straight", () => {
    for (const level of LEVELS) {
      const deal = jigsawDeal(level, 12345);
      for (let slot = 0; slot < pieceCount(level); slot++) {
        const s = pieceSides(deal, slot);
        const col = slot % deal.cols;
        const row = Math.floor(slot / deal.cols);
        expect(s.top === 0).toBe(row === 0);
        expect(s.left === 0).toBe(col === 0);
        expect(s.bottom === 0).toBe(row === deal.rows - 1);
        expect(s.right === 0).toBe(col === deal.cols - 1);
        if (col < deal.cols - 1) expect(s.right + pieceSides(deal, slot + 1).left).toBe(0);
        if (row < deal.rows - 1) expect(s.bottom + pieceSides(deal, slot + deal.cols).top).toBe(0);
        expect(isEdgeSlot(deal, slot)).toBe(s.top === 0 || s.left === 0 || s.bottom === 0 || s.right === 0);
        if (isCornerSlot(deal, slot)) expect(isEdgeSlot(deal, slot)).toBe(true);
      }
      expect(Array.from({ length: pieceCount(level) }, (_, i) => i).filter((s) => isCornerSlot(deal, s))).toHaveLength(4);
    }
  });
});

describe("Jigsaw rules", () => {
  const deal = jigsawDeal("beginner", 99);

  it("keeps a piece put on its own space, and sends a piece that doesn't fit back to the tray (the try still counts)", () => {
    const piece = 0;
    const right = deal.slotOfPiece[piece];
    const wrong = (right + 1) % 9;
    const miss = placePiece(newJigsawState(deal), deal, piece, wrong)!;
    expect(miss.fits).toBe(false);
    expect(miss.state.pieceAt.every((p) => p === -1)).toBe(true);
    expect(miss.state.placements).toEqual([{ piece, slot: wrong }]);
    const hit = placePiece(miss.state, deal, piece, right)!;
    expect(hit.fits).toBe(true);
    expect(hit.state.pieceAt[right]).toBe(piece);
    expect(hit.state.placed).toBe(1);
    expect(isPiecePlaced(hit.state, deal, piece)).toBe(true);
  });

  it("refuses a placed piece, a filled space, numbers off the board, and anything after the picture is done", () => {
    const piece = 0;
    const right = deal.slotOfPiece[piece];
    const s = placePiece(newJigsawState(deal), deal, piece, right)!.state;
    expect(placePiece(s, deal, piece, right)).toBeNull();
    expect(placePiece(s, deal, piece, (right + 1) % 9)).toBeNull();
    const other = deal.slotOfPiece.indexOf((right + 1) % 9);
    expect(placePiece(s, deal, other === -1 ? 1 : 1, right)).toBeNull();
    expect(placePiece(s, deal, 9, 0)).toBeNull();
    expect(placePiece(s, deal, 1, 9)).toBeNull();
    expect(placePiece(s, deal, -1, 0)).toBeNull();
    expect(placePiece(s, deal, 0.5, 0)).toBeNull();
    const done = replayJigsaw(deal, deal.slotOfPiece.map((slot, p) => ({ piece: p, slot })))!;
    expect(done.done).toBe(true);
    expect(placePiece(done, deal, 0, deal.slotOfPiece[0])).toBeNull();
  });

  it("replays random games exactly, accepting only one that ends with every piece in place", () => {
    for (const level of LEVELS) {
      for (let g = 0; g < 30; g++) {
        const seed = dealSeed("jigsaw", puzzleIdFor(level, g + 1));
        const d = jigsawDeal(level, seed);
        const placements = randomGame(d, 400 + g);
        expect(isCompletedJigsaw(level, seed, placements)).toBe(true);
        // One fewer: not finished. Through text: the same game.
        expect(isCompletedJigsaw(level, seed, placements.slice(0, -1))).toBe(false);
        expect(parsePlacements(formatPlacements(placements))).toEqual(placements);
        // Another deal's pieces belong elsewhere: the list is no finished game there.
        expect(isCompletedJigsaw(level, seed + 1, placements)).toBe(false);
        // Anything after the end is illegal.
        expect(replayJigsaw(d, [...placements, placements[placements.length - 1]])).toBeNull();
      }
    }
  });

  it("caps a game's placements", () => {
    const big = jigsawDeal("expert", 7);
    let state = newJigsawState(big);
    const piece = 0;
    const wrong = (big.slotOfPiece[0] + 1) % 48;
    for (let i = 0; i < JIGSAW_MAX_PLACEMENTS; i++) state = placePiece(state, big, piece, wrong)!.state;
    expect(placePiece(state, big, 0, big.slotOfPiece[0])).toBeNull();
  });

  it("reads only well-formed placement lists", () => {
    expect(parsePlacements("")).toEqual([]);
    expect(parsePlacements("0a")).toEqual([{ piece: 0, slot: 10 }]);
    expect(parsePlacements("0")).toBeNull();
    expect(parsePlacements("0-")).toBeNull();
    expect(parsePlacements("0Z")).toBeNull(); // 61, above the biggest board
    expect(parsePlacements("0".repeat(JIGSAW_MAX_PLACEMENTS * 2 + 2))).toBeNull();
  });
});
