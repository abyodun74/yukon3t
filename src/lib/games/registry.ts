// The Games hub's games, pure and client-safe. Phase 1 added solo Sudoku; Phase 2 added two more solo games, Memory
// Pairs and Merge; Phase 3 adds Four in a Row (solo against the computer, and head-to-head in a shared Circle or
// Collab: src/lib/games/matches.ts); Phase 4 adds Chess (solo against the built-in computer at three levels, and
// head-to-head through the same shared matches); Phase 5 adds Pool (simplified 8-ball) and Snooker (six-red, no
// scoring), each solo against the built-in computer and head-to-head (src/lib/games/cue/); Phase 6 adds Word Tiles (our
// own word-tile game, English only for now: src/lib/games/word-tiles/), solo against the computer and head-to-head; Phase 7
// adds Penalty Shootout (key "soccer": src/lib/games/soccer/), solo against the computer and two players on one device; Phase 8
// adds Ghost Racing (key "racing": src/lib/games/racing/), solo time trials against computer ghosts and races against
// members' shared ghosts in a Circle or Collab; Phase 9 adds Tic-Tac-Toe (key "ticTacToe": src/lib/games/tictactoe/), solo
// against the computer and head-to-head in a shared match, and Jigsaw (key "jigsaw": src/lib/games/jigsaw/), solo picture
// puzzles drawn from the deal's seed; Phase 10 adds Blackjack (key "blackjack": src/lib/games/blackjack/), a solo card
// game against the dealer with nothing staked, and Bowling (key "bowling": src/lib/games/bowling/), solo against the
// computer and two to four players on one device. Adding a game means one entry here, its board in the hub's BOARDS map
// (src/components/games/games-hub.tsx, typed by GameKey so it can't be forgotten), its N in
// UNLOCK_AFTER_CLEARED_BY_GAME (src/lib/games/progress.ts, also typed by GameKey), its name in the `games` dictionary
// area in all nine languages, and its own actions; progress (GameProgress) is already per game.
// Tests: progress.test.ts.

import { GAME_DIFFICULTIES, type GameDifficulty } from "@/lib/games/progress";

export const GAME_KEYS = ["sudoku", "memory", "merge", "fourInARow", "chess", "pool", "snooker", "wordTiles", "soccer", "racing", "ticTacToe", "jigsaw", "blackjack", "bowling"] as const;
export type GameKey = (typeof GAME_KEYS)[number];

export type GameEntry = {
  key: GameKey;
  /** The levels it has, easiest first (each later one unlocks from the one before: progress.ts). */
  difficulties: readonly GameDifficulty[];
};

export const GAMES: readonly GameEntry[] = [
  { key: "sudoku", difficulties: GAME_DIFFICULTIES },
  { key: "memory", difficulties: GAME_DIFFICULTIES },
  { key: "merge", difficulties: GAME_DIFFICULTIES },
  { key: "fourInARow", difficulties: GAME_DIFFICULTIES },
  { key: "chess", difficulties: GAME_DIFFICULTIES },
  { key: "pool", difficulties: GAME_DIFFICULTIES },
  { key: "snooker", difficulties: GAME_DIFFICULTIES },
  { key: "wordTiles", difficulties: GAME_DIFFICULTIES },
  { key: "soccer", difficulties: GAME_DIFFICULTIES },
  { key: "racing", difficulties: GAME_DIFFICULTIES },
  { key: "ticTacToe", difficulties: GAME_DIFFICULTIES },
  { key: "jigsaw", difficulties: GAME_DIFFICULTIES },
  { key: "blackjack", difficulties: GAME_DIFFICULTIES },
  { key: "bowling", difficulties: GAME_DIFFICULTIES },
];

export function isGameKey(value: unknown): value is GameKey {
  return typeof value === "string" && (GAME_KEYS as readonly string[]).includes(value);
}
