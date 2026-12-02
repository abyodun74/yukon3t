// Memory Pairs, pure and client-safe: the levels, the seeded layout, the flip rules and the server's replay of a played
// game. The browser plays with exactly these functions and the server checks a finished game by replaying the same
// flips with them (actions/games.ts), so the two can never disagree. Tests: rules.test.ts.
//
// Rules: flip one card, then a second. Two cards with the same picture stay face up (a match); two different ones
// flip back after MEMORY_MISMATCH_DELAY_MS. While two unmatched cards are showing, every tap is ignored (never a third
// card). A game is done when every pair is matched. A "turn" is two flips; the turn count is shown to the player only.
//
// Replay: a played game is the list of the cards flipped, in order (only the flips the board accepted). A pending
// mismatch is put face down before the next flip, exactly as the board does after its delay. A replay is accepted only
// when every flip is legal (an existing card, not already face up or matched) and the last flip matches the last pair.

import { seededRandom, shuffled } from "@/lib/games/seeded";
import { MEMORY_ICON_KEYS, type MemoryIconKey } from "@/lib/games/memory/icons";
import type { GameDifficulty } from "@/lib/games/progress";

/** How long two different cards stay face up before they flip back. The only place this number lives. */
export const MEMORY_MISMATCH_DELAY_MS = 900;

/** How long a card's turn takes (globals.css `.memory-card-inner` transition: keep the two equal). */
export const MEMORY_FLIP_MS = 300;

/** Grid size per level: `wide` columns on a wide screen (rows = cards / wide); a phone uses `narrow` columns. */
export type MemoryLevel = { pairs: number; wide: number; narrow: number };

/** Beginner 4 × 3 (6 pairs), Intermediate 6 × 4 (12 pairs), Expert 8 × 6 (24 pairs). */
export const MEMORY_LEVELS: Readonly<Record<GameDifficulty, MemoryLevel>> = {
  beginner: { pairs: 6, wide: 4, narrow: 3 },
  intermediate: { pairs: 12, wide: 6, narrow: 4 },
  expert: { pairs: 24, wide: 8, narrow: 6 },
};

/** The most flips a submitted game may have: far more than anyone needs (24 pairs take 48 flips with perfect recall). */
export const MEMORY_MAX_FLIPS = 4000;

/** The cards of a deal, in board order (reading order: left to right, top to bottom): each card's picture. */
export function memoryDeck(difficulty: GameDifficulty, seed: number): MemoryIconKey[] {
  const { pairs } = MEMORY_LEVELS[difficulty];
  const random = seededRandom(seed);
  const pictures = shuffled(MEMORY_ICON_KEYS, random).slice(0, pairs);
  return shuffled([...pictures, ...pictures], random);
}

export type MemoryState = {
  /** Cards matched so far (face up for good). */
  matched: boolean[];
  /** Unmatched cards face up right now: none, one, or two (a mismatch waiting to flip back). */
  open: number[];
  /** Turns taken (a turn = the second card of a pair flipped). */
  turns: number;
};

export function newMemoryState(cards: number): MemoryState {
  return { matched: Array(cards).fill(false), open: [], turns: 0 };
}

export type FlipResult =
  | { kind: "ignored"; state: MemoryState }
  | { kind: "revealed"; state: MemoryState }
  | { kind: "matched"; state: MemoryState; done: boolean }
  | { kind: "mismatch"; state: MemoryState };

/** Whether a tap on `index` would be accepted right now. */
export function canFlip(state: MemoryState, index: number): boolean {
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index < state.matched.length &&
    !state.matched[index] &&
    state.open.length < 2 &&
    !state.open.includes(index)
  );
}

/** Flips card `index`. Anything not allowed (a matched or open card, a third card, no such card) is ignored. */
export function flipCard(state: MemoryState, deck: readonly MemoryIconKey[], index: number): FlipResult {
  if (deck.length !== state.matched.length || !canFlip(state, index)) return { kind: "ignored", state };
  if (state.open.length === 0) return { kind: "revealed", state: { ...state, open: [index] } };
  const first = state.open[0];
  const turns = state.turns + 1;
  if (deck[first] === deck[index]) {
    const matched = [...state.matched];
    matched[first] = true;
    matched[index] = true;
    return { kind: "matched", state: { matched, open: [], turns }, done: matched.every(Boolean) };
  }
  return { kind: "mismatch", state: { ...state, open: [first, index], turns } };
}

/** Puts a showing mismatch face down (after the delay). Anything else is returned as it is. */
export function settleMismatch(state: MemoryState): MemoryState {
  return state.open.length === 2 ? { ...state, open: [] } : state;
}

export function isMemoryDone(state: MemoryState): boolean {
  return state.matched.length > 0 && state.matched.every(Boolean);
}

export type MemoryReplay =
  | { ok: true; state: MemoryState; done: boolean }
  | { ok: false; reason: "illegal_flip"; at: number };

/**
 * Replays flips from a new game: legal only if every flip is accepted (a pending mismatch is settled first, as the
 * board does). `done` = every pair matched. Bounded: at most MEMORY_MAX_FLIPS flips are looked at (longer is illegal).
 */
export function replayMemory(deck: readonly MemoryIconKey[], flips: readonly number[]): MemoryReplay {
  if (flips.length > MEMORY_MAX_FLIPS) return { ok: false, reason: "illegal_flip", at: MEMORY_MAX_FLIPS };
  let state = newMemoryState(deck.length);
  for (let i = 0; i < flips.length; i++) {
    const result = flipCard(settleMismatch(state), deck, flips[i]);
    if (result.kind === "ignored") return { ok: false, reason: "illegal_flip", at: i };
    state = result.state;
  }
  return { ok: true, state, done: isMemoryDone(state) };
}

/** The verdict the server needs: a legal game that ends with every pair matched. */
export function isCompletedMemoryGame(difficulty: GameDifficulty, seed: number, flips: readonly number[]): boolean {
  const replay = replayMemory(memoryDeck(difficulty, seed), flips);
  return replay.ok && replay.done;
}

/** A card's row and column (0-based) for a layout of `columns` columns: cards are laid out in reading order. */
export function cardPosition(index: number, columns: number): { row: number; col: number } {
  return { row: Math.floor(index / columns), col: index % columns };
}

/** Arrow-key navigation over a `cards`-card grid of `columns` columns (ltr in every language). Null = not a move key. */
export function moveCardFocus(index: number, key: string, cards: number, columns: number): number | null {
  const { row, col } = cardPosition(index, columns);
  const rows = Math.ceil(cards / columns);
  let next: number;
  if (key === "ArrowRight") next = col < columns - 1 ? index + 1 : index;
  else if (key === "ArrowLeft") next = col > 0 ? index - 1 : index;
  else if (key === "ArrowDown") next = row < rows - 1 ? index + columns : index;
  else if (key === "ArrowUp") next = row > 0 ? index - columns : index;
  else if (key === "Home") next = row * columns;
  else if (key === "End") next = row * columns + columns - 1;
  else return null;
  return Math.min(Math.max(next, 0), cards - 1);
}
