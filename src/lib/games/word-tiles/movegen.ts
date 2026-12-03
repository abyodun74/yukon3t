// Word Tiles move generator (Games hub Phase 6), pure and client-safe: every legal placement for a rack, found with the
// anchor / cross-check method over the DAWG (Appel and Jacobson, "The World's Fastest Scrabble Program", 1988; the
// algorithm, not any of its data). For each direction: every empty square gets the set of letters that make a valid
// word with the tiles above and below it (its cross-check) and that crossing word's existing points; moves are then
// grown from each anchor (an empty square next to a tile, or the start square on an empty board) by a left part over
// the empty, non-anchor squares before it (or the tiles already there) and an extension to the right through the DAWG,
// placing only rack tiles that pass the square's cross-check. A single-tile move found in both directions is kept once.
// Points are worked out while growing (the same rules as rules.ts formedWords: letter premiums on new tiles only, then
// word premiums under new tiles, crossing words included, the full-rack bonus); movegen.test.ts checks both the move
// set (against brute force on small boards) and every score (against rules.ts).
//
// Effort is bounded by a fixed BUDGET of DAWG edges examined, never a clock: a search that runs out stops where it is,
// at the same place on every machine, so the computer stays deterministic and the server's replay matches the browser.

import {
  DAWG_CHILD_SHIFT,
  DAWG_LAST,
  DAWG_LETTER_MASK,
  DAWG_TERMINAL,
  dawgEdge,
  type Dawg,
} from "@/lib/games/word-tiles/dawg";
import { BLANK, RACK_SIZE } from "@/lib/games/word-tiles/language";
import {
  letterMultiplier,
  wordMultiplier,
} from "@/lib/games/word-tiles/layout";
import type {
  Board,
  Placement,
  WordTilesGame,
} from "@/lib/games/word-tiles/rules";

export type GeneratedMove = { tiles: Placement[]; score: number };
export type GeneratedMoves = {
  moves: GeneratedMove[];
  complete: boolean;
  examined: number;
};

/** Effort used when a caller doesn't say: plenty for any rack without blanks on a normal board. */
export const DEFAULT_MOVEGEN_BUDGET = 400_000;

const ALL = 0x3ffffff;

/** The child node of an edge, or -1 (inside this file the root is node 0, so "no child" is -1, not 0). */
const childOf = (edge: number) => {
  const c = edge >>> DAWG_CHILD_SHIFT;
  return c === 0 ? -1 : c;
};

export function generateMoves(
  game: WordTilesGame,
  board: Board,
  rack: string,
  dawg: Dawg,
  budget: number = DEFAULT_MOVEGEN_BUDGET,
): GeneratedMoves {
  const n = game.layout.size;
  const { edges } = dawg;
  const alphabet = game.tiles.alphabet;
  const values = game.tiles.values;
  const premium = game.layout.premium;
  const letterIndex = new Map([...alphabet].map((ch, i) => [ch, i]));
  // The board as letter indexes (-1 empty) and whether each tile is a blank.
  const cell = new Int8Array(n * n).fill(-1);
  const cellValue = new Int16Array(n * n);
  let empty = true;
  for (let i = 0; i < n * n; i++) {
    const t = board[i];
    if (!t) continue;
    empty = false;
    cell[i] = letterIndex.get(t.letter) ?? -1;
    cellValue[i] = t.blank ? 0 : values[cell[i]];
  }
  const counts = new Int8Array(alphabet.length + 1);
  for (const tile of rack) {
    if (tile === BLANK) counts[alphabet.length]++;
    else {
      const i = letterIndex.get(tile);
      if (i !== undefined) counts[i]++;
    }
  }
  const blankSlot = alphabet.length;
  const rackSize = rack.length;
  const moves: GeneratedMove[] = [];
  const seenSingles = new Set<string>();
  let examined = 0;
  let stopped = false;

  // Moves without a blank first (cheap, and always complete within any level's budget), then, with what is left of the
  // budget, the moves that use a blank (a blank multiplies the search by the alphabet), so a tight budget can only
  // ever cut blank moves short, never the ordinary ones.
  const blanksInRack = counts[blankSlot];
  for (const withBlanks of blanksInRack > 0 ? [false, true] : [false]) {
    counts[blankSlot] = withBlanks ? blanksInRack : 0;
    for (const horizontal of [true, false]) {
      if (stopped) break;
      const at = (line: number, pos: number) =>
        horizontal ? line * n + pos : pos * n + line;
      // Cross-checks for this direction: the crossing word runs perpendicular to `horizontal`.
      const crossMask = new Int32Array(n * n);
      const crossScore = new Int32Array(n * n).fill(-1);
      const anchor = new Uint8Array(n * n);
      for (let line = 0; line < n; line++) {
        for (let pos = 0; pos < n; pos++) {
          const i = at(line, pos);
          if (cell[i] >= 0) continue;
          // Perpendicular neighbours: (line - 1, pos) and (line + 1, pos) in this direction's coordinates.
          const before: number[] = [];
          let sum = 0;
          for (let l = line - 1; l >= 0 && cell[at(l, pos)] >= 0; l--) {
            before.unshift(cell[at(l, pos)]);
            sum += cellValue[at(l, pos)];
          }
          const after: number[] = [];
          for (let l = line + 1; l < n && cell[at(l, pos)] >= 0; l++) {
            after.push(cell[at(l, pos)]);
            sum += cellValue[at(l, pos)];
          }
          const alongNeighbour =
            (pos > 0 && cell[at(line, pos - 1)] >= 0) ||
            (pos < n - 1 && cell[at(line, pos + 1)] >= 0);
          if (before.length > 0 || after.length > 0 || alongNeighbour)
            anchor[i] = 1;
          if (before.length === 0 && after.length === 0) {
            crossMask[i] = ALL;
            continue;
          }
          crossScore[i] = sum;
          let mask = 0;
          let node = 0;
          let ok = true;
          for (const l of before) {
            const e = dawgEdge(edges, node, l);
            if (e < 0) {
              ok = false;
              break;
            }
            node = edges[e] >>> DAWG_CHILD_SHIFT;
            if (node === 0) {
              ok = false;
              break;
            }
          }
          if (ok) {
            for (let e = node; ; e++) {
              const edge = edges[e];
              const letter = edge & DAWG_LETTER_MASK;
              if (after.length === 0) {
                if (edge & DAWG_TERMINAL) mask |= 1 << letter;
              } else {
                let m = edge >>> DAWG_CHILD_SHIFT;
                let found = m !== 0;
                for (let k = 0; k < after.length && found; k++) {
                  const f = dawgEdge(edges, m, after[k]);
                  if (f < 0) found = false;
                  else if (k === after.length - 1)
                    found = (edges[f] & DAWG_TERMINAL) !== 0;
                  else {
                    m = edges[f] >>> DAWG_CHILD_SHIFT;
                    found = m !== 0;
                  }
                }
                if (found) mask |= 1 << letter;
              }
              if (edge & DAWG_LAST) break;
            }
          }
          crossMask[i] = mask;
        }
      }
      if (empty) {
        anchor.fill(0);
        anchor[game.layout.start] = 1;
      }

      // The tiles placed so far in the current attempt: positions along the line and what went there.
      const placedPos: number[] = [];
      const placedLetter: number[] = [];
      const placedBlank: boolean[] = [];

      const record = (line: number) => {
        if (withBlanks && !placedBlank.includes(true)) return;
        // Points for the move as it stands (positions in placedPos on `line`).
        let lo = Math.min(...placedPos);
        let hi = Math.max(...placedPos);
        while (lo > 0 && cell[at(line, lo - 1)] >= 0) lo--;
        while (hi < n - 1 && cell[at(line, hi + 1)] >= 0) hi++;
        let main = 0;
        let mult = 1;
        let crosses = 0;
        for (let pos = lo; pos <= hi; pos++) {
          const i = at(line, pos);
          const k = placedPos.indexOf(pos);
          if (k < 0) {
            main += cellValue[i];
            continue;
          }
          const v = placedBlank[k] ? 0 : values[placedLetter[k]];
          const lm = letterMultiplier(premium[i]);
          const wm = wordMultiplier(premium[i]);
          main += v * lm;
          mult *= wm;
          if (crossScore[i] >= 0) crosses += (crossScore[i] + v * lm) * wm;
        }
        // A single tile forms a word along this line only if hi > lo; its crossing word is counted by the other direction.
        const tiles: Placement[] = placedPos.map((pos, k) => {
          const i = at(line, pos);
          return {
            row: Math.floor(i / n),
            col: i % n,
            letter: alphabet[placedLetter[k]],
            blank: placedBlank[k],
          };
        });
        tiles.sort((a, b) => a.row - b.row || a.col - b.col);
        const score =
          main * mult +
          crosses +
          (placedPos.length === RACK_SIZE ? game.tiles.fullRackBonus : 0);
        if (tiles.length === 1) {
          const t = tiles[0];
          const key = `${t.row},${t.col},${t.letter},${t.blank ? 1 : 0}`;
          if (seenSingles.has(key)) return;
          seenSingles.add(key);
        }
        moves.push({ tiles, score });
      };

      // Grows the word to the right from `pos`, at DAWG node `node`; `anchorPos` must be covered by a new tile.
      const extendRight = (
        line: number,
        node: number,
        pos: number,
        anchorPos: number,
      ) => {
        if (stopped || pos >= n || node < 0) return;
        const i = at(line, pos);
        if (cell[i] >= 0) {
          examined++;
          const e = dawgEdge(edges, node, cell[i]);
          if (e < 0) return;
          const edge = edges[e];
          if (
            edge & DAWG_TERMINAL &&
            pos > anchorPos &&
            (pos + 1 >= n || cell[at(line, pos + 1)] < 0)
          )
            record(line);
          extendRight(line, childOf(edge), pos + 1, anchorPos);
          return;
        }
        const mask = crossMask[i];
        for (let e = node; ; e++) {
          if (++examined > budget) {
            stopped = true;
            return;
          }
          const edge = edges[e];
          const letter = edge & DAWG_LETTER_MASK;
          if (mask & (1 << letter)) {
            const ends =
              (edge & DAWG_TERMINAL) !== 0 &&
              (pos + 1 >= n || cell[at(line, pos + 1)] < 0);
            const child = childOf(edge);
            for (const blank of [false, true]) {
              const slot = blank ? blankSlot : letter;
              if (counts[slot] <= 0) continue;
              counts[slot]--;
              placedPos.push(pos);
              placedLetter.push(letter);
              placedBlank.push(blank);
              if (ends) record(line);
              // Grow on while tiles are left, or through tiles already on the board.
              if (
                child >= 0 &&
                (placedPos.length < rackSize ||
                  (pos + 1 < n && cell[at(line, pos + 1)] >= 0))
              ) {
                extendRight(line, child, pos + 1, anchorPos);
              }
              placedPos.pop();
              placedLetter.pop();
              placedBlank.pop();
              counts[slot]++;
              if (stopped) return;
            }
          }
          if (edge & DAWG_LAST) break;
        }
      };

      // Left parts over `limit` empty non-anchor squares before the anchor; each part is laid out at anchor - length.
      const leftPart = (
        line: number,
        node: number,
        anchorPos: number,
        limit: number,
        part: number[],
        partBlank: boolean[],
      ) => {
        if (stopped) return;
        // Lay the current left part down, then grow right from the anchor.
        const start = anchorPos - part.length;
        for (let k = 0; k < part.length; k++) {
          placedPos.push(start + k);
          placedLetter.push(part[k]);
          placedBlank.push(partBlank[k]);
        }
        extendRight(line, node, anchorPos, anchorPos);
        for (let k = 0; k < part.length; k++) {
          placedPos.pop();
          placedLetter.pop();
          placedBlank.pop();
        }
        if (limit <= 0 || node < 0 || part.length + 1 >= rackSize) return;
        for (let e = node; ; e++) {
          if (++examined > budget) {
            stopped = true;
            return;
          }
          const edge = edges[e];
          const letter = edge & DAWG_LETTER_MASK;
          const child = childOf(edge);
          if (child >= 0) {
            for (const blank of [false, true]) {
              const slot = blank ? blankSlot : letter;
              if (counts[slot] <= 0) continue;
              counts[slot]--;
              part.push(letter);
              partBlank.push(blank);
              leftPart(line, child, anchorPos, limit - 1, part, partBlank);
              part.pop();
              partBlank.pop();
              counts[slot]++;
              if (stopped) return;
            }
          }
          if (edge & DAWG_LAST) break;
        }
      };

      for (let line = 0; line < n && !stopped; line++) {
        for (let pos = 0; pos < n && !stopped; pos++) {
          if (!anchor[at(line, pos)]) continue;
          if (pos > 0 && cell[at(line, pos - 1)] >= 0) {
            // The tiles already before the anchor are the fixed left part.
            let s = pos - 1;
            while (s > 0 && cell[at(line, s - 1)] >= 0) s--;
            let node = 0;
            for (let p = s; p < pos && node !== -1; p++) {
              examined++;
              const e = dawgEdge(edges, node, cell[at(line, p)]);
              node = e < 0 ? -1 : childOf(edges[e]);
            }
            if (node >= 0) extendRight(line, node, pos, pos);
          } else {
            let limit = 0;
            for (
              let p = pos - 1;
              p >= 0 && !anchor[at(line, p)] && cell[at(line, p)] < 0;
              p--
            )
              limit++;
            leftPart(line, 0, pos, limit, [], []);
          }
        }
      }
    }
  }
  return { moves, complete: !stopped, examined };
}
