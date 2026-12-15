"use server";

import { revalidatePath } from "next/cache";
import { requireVerifiedUser } from "@/lib/auth-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  chessSubmitSchema,
  fourSubmitSchema,
  gameDealRequestSchema,
  memorySubmitSchema,
  mergeSubmitSchema,
  poolSubmitSchema,
  racingSubmitSchema,
  snookerSubmitSchema,
  soccerSubmitSchema,
  jigsawSubmitSchema,
  blackjackSubmitSchema,
  bowlingSubmitSchema,
  ticTacToeSubmitSchema,
  sudokuPuzzleRequestSchema,
  sudokuSubmitSchema,
  wordTilesSubmitSchema,
} from "@/lib/validations";
import {
  clearedCounts,
  difficultyOfPuzzleId,
  isDifficultyUnlocked,
  newlyUnlockedDifficulty,
  progressView,
  type GameDifficulty,
  type GameProgressView,
} from "@/lib/games/progress";
import type { GameKey } from "@/lib/games/registry";
import { loadClearedPuzzleIds, recordPuzzleCleared } from "@/lib/games/games-data";
import { isSudokuSolution, nextSudokuPuzzle, sudokuPuzzleView, type SudokuPuzzleView } from "@/lib/games/sudoku-data";
import { dealView, nextDeal, type DealtGame, type IssuedDeal } from "@/lib/games/deals";
import { checkDealTicket, dealTicketSecret, issueDealTicket } from "@/lib/games/deal-ticket";
import { isCompletedMemoryGame } from "@/lib/games/memory/rules";
import { isClearedMergeGame, parseMoves } from "@/lib/games/merge/rules";
import { isClearedFourGame } from "@/lib/games/four/solo";
import { parseColumns } from "@/lib/games/four/rules";
import { isClearedChessGame } from "@/lib/games/chess/solo";
import { parseUciList } from "@/lib/games/chess/rules";
import { isClearedCueGame } from "@/lib/games/cue/solo";
import { parseShotList } from "@/lib/games/cue/shot";
import { isClearedWordTilesGame } from "@/lib/games/word-tiles/solo";
import { parseMoveList } from "@/lib/games/word-tiles/rules";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { isClearedSoccerGame } from "@/lib/games/soccer/solo";
import { parseChoiceList } from "@/lib/games/soccer/shootout";
import { racingClearVerdict } from "@/lib/games/racing/solo";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { isClearedTicTacToeGame } from "@/lib/games/tictactoe/solo";
import { TTT_VARIANTS, parseCells } from "@/lib/games/tictactoe/rules";
import { isCompletedJigsaw, parsePlacements } from "@/lib/games/jigsaw/rules";
import { isClearedBlackjackRound, parseDecisions } from "@/lib/games/blackjack/rules";
import { isClearedBowlingGame, BOWLING_SOLO_MAX_ROLLS } from "@/lib/games/bowling/solo";
import { parseRolls } from "@/lib/games/bowling/roll";

// Games hub (/games): solo Sudoku (Phase 1), solo Memory Pairs and Merge (Phase 2), solo Four in a Row against the
// built-in computer (Phase 3), solo Chess against the built-in computer (Phase 4) and solo Pool and Snooker against the
// built-in computer (Phase 5) and solo Word Tiles against the built-in computer (Phase 6) and the solo Penalty Shootout
// against the built-in computer (Phase 7) and solo Ghost Racing against the built-in computer ghosts (Phase 8) and solo
// Tic-Tac-Toe against the built-in computer and Jigsaw (Phase 9) and solo Blackjack against the dealer and solo Bowling
// against the built-in computer (Phase 10; Ghost Racing's shared runs
// are actions/game-ghosts.ts; two players on one device is client-only and calls nothing here; the shared head-to-head
// matches of all of them are actions/game-matches.ts and never touch progress). Every action re-derives the player
// from the session (requireVerifiedUser: never a guest, never an unverified or inactive account), validates with Zod,
// and decides everything on the server: which levels are open (from this person's own cleared puzzles,
// src/lib/games/progress.ts) and whether a game is finished. A browser only ever gets a puzzle's id and givens or a
// deal's id, seed and opaque ticket, and its own progress counts; never a Sudoku solution, never a User row, never anyone else's
// progress. A clear counts once per puzzle or deal (recordPuzzleCleared), and a level still locked for this person is
// refused even with a valid proof.
//
// How Memory Pairs, Merge and solo Four in a Row are checked, and its honest limit: the server hands out a numbered deal (its seed comes
// from its id, src/lib/games/deals.ts), the browser plays it locally, and a finished game is the list of cards flipped
// (Memory), of moves made (Merge) or of the columns the player dropped a disc into (Four in a Row, whose computer
// answers are a deterministic function of the deal's seed and the board, src/lib/games/four/ai.ts). The server replays that list from the seed with the same pure rules the board
// uses and accepts only a legal list that ends with every pair matched (Memory) or in which the level's target tile
// appears (Merge) or with the player's own four in a row on their last disc (Four in a Row). Solo Tic-Tac-Toe and Jigsaw
// (Phase 9) work the same way: the player's own squares (the computer's answers replayed from the seed) and every
// placement tried (piece -> space), accepted only with the player's line on their last square or every piece in place.
// Blackjack and solo Bowling (Phase 10) too: the decisions of a round (the cards dealt from the seed), accepted only when
// the round ends taken by the player; the person's aimed throws (the computer's throws and everyone's release wobble
// from the seed, through the same lane physics), accepted only when after ten frames each their total is higher. Each deal also comes with a ticket (src/lib/games/deal-ticket.ts: signed and encrypted with the
// server's AUTH_SECRET, stateless, so no schema change) saying who it was issued to, for which game and deal, and when.
// A finished game is checked only with its own untampered, unexpired (DEAL_TICKET_MAX_AGE_MS, a week) ticket for this
// same person, game and deal, and only once at least minPlayMs(game, steps) has passed since the ticket was issued (a
// constant minimum plus DEAL_MS_PER_STEP per flip or move, deals.ts); anything else is "check_failed". An honest board
// waits out that floor itself before sending (waitBeforeCheckMs), so it is never refused as too quick.
// The honest limit that remains: the seed still has to reach the browser for local play, so a modified client can
// still work out a valid list without really playing; it now has to fetch a real deal for its own account and wait out
// the floor before the server will take it. That is raised, not eliminated, and accepted on purpose: these are
// personal progress only, nothing is ranked, compared or shown to anyone else, so a fabricated clear only changes what
// that person sees.

export type GamesError = "invalid" | "locked" | "rate_limited" | "not_solved" | "check_failed";

type Result<T> = ({ error: null } & T) | { error: GamesError };

type ClearResult = Result<{ newlyCleared: boolean; unlocked: GameDifficulty | null; progress: GameProgressView }>;

/** A verified clear: recorded once, with the level it opened (if any) and the new counts. */
async function recordClear(userId: string, game: GameKey, id: string): Promise<ClearResult> {
  const { newlyCleared, before, after } = await recordPuzzleCleared(userId, game, id);
  if (newlyCleared) revalidatePath("/games");
  return {
    error: null,
    newlyCleared,
    unlocked: newlyCleared ? newlyUnlockedDifficulty(before, after, game) : null,
    progress: progressView(after, game),
  };
}

/** The next Sudoku at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadSudokuPuzzle(input: {
  difficulty: GameDifficulty;
  afterId?: string | null;
}): Promise<Result<{ puzzle: SudokuPuzzleView; cleared: boolean; progress: GameProgressView }>> {
  const user = await requireVerifiedUser();
  const parsed = sudokuPuzzleRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gamePuzzle", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "sudoku");
  if (!isDifficultyUnlocked(parsed.data.difficulty, clearedCounts(clearedIds), "sudoku")) return { error: "locked" };
  const puzzle = nextSudokuPuzzle(parsed.data.difficulty, clearedIds, parsed.data.afterId);
  return { error: null, puzzle, cleared: clearedIds.includes(puzzle.id), progress: progressView(clearedIds, "sudoku") };
}

/**
 * Checks a finished board. Solved = exactly the stored solution of that puzzle (a full, rule-abiding board that keeps
 * the givens is that solution, since every puzzle has exactly one). A first clear is recorded once (replays and
 * repeated submits count nothing) and answers which level, if any, it just opened.
 */
export async function submitSudokuSolution(input: { puzzleId: string; grid: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = sudokuSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { puzzleId } = parsed.data;
  const difficulty = difficultyOfPuzzleId(puzzleId);
  if (!difficulty || !sudokuPuzzleView(puzzleId)) return { error: "invalid" };
  if (!(await checkRateLimit("gameSolveCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "sudoku");
  // A level still locked for this person can't be cleared (its puzzles are never handed out to them either).
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "sudoku")) return { error: "locked" };
  const grid = [...parsed.data.grid].map(Number);
  if (!isSudokuSolution(puzzleId, grid)) return { error: "not_solved" };
  return recordClear(user.id, "sudoku", puzzleId);
}

type DealResult = Result<{ deal: IssuedDeal; cleared: boolean; progress: GameProgressView }>;

/** The next deal of a seeded game at `difficulty`, if that level is open (shared by the two loaders below). */
async function nextDealFor(userId: string, game: DealtGame, difficulty: GameDifficulty, afterId?: string | null): Promise<DealResult> {
  const clearedIds = await loadClearedPuzzleIds(userId, game);
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), game)) return { error: "locked" };
  const view = nextDeal(game, difficulty, clearedIds, afterId);
  const ticket = await issueDealTicket(dealTicketSecret(), { userId, game, dealId: view.id });
  return { error: null, deal: { ...view, ticket }, cleared: clearedIds.includes(view.id), progress: progressView(clearedIds, game) };
}

/** The next Memory Pairs deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadMemoryDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMemoryDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "memory", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a finished Memory Pairs game: its deal's ticket must be this person's, unexpired and old enough for this many
 * flips (else "check_failed"); then the flips are replayed from the deal's seed with the board's own rules and
 * accepted only if every flip is legal and the last one matches the last pair. A first clear is recorded once.
 */
export async function submitMemoryGame(input: { dealId: string; flips: number[]; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = memorySubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, flips, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("memory", difficulty, dealId) : null;
  if (!difficulty || !deal) return { error: "invalid" };
  if (!(await checkRateLimit("gameMemoryCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "memory");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "memory")) return { error: "locked" };
  const expected = { userId: user.id, game: "memory" as const, dealId, steps: flips.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isCompletedMemoryGame(difficulty, deal.seed, flips)) return { error: "not_solved" };
  return recordClear(user.id, "memory", dealId);
}

/** The next Merge deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadMergeDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameMergeDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "merge", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a Merge "level cleared" claim: its deal's ticket must be this person's, unexpired and old enough for this many
 * moves (else "check_failed"); then the moves (directions only) are replayed from the deal's seed with the board's
 * own rules and accepted only if every move is legal and the level's target tile appears. Bounded CPU: the list is at
 * most MERGE_MAX_MOVES letters (Zod) and each move is a few array passes over at most 25 cells. A first clear is
 * recorded once (playing on after the target counts nothing more).
 */
export async function submitMergeGame(input: { dealId: string; moves: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = mergeSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("merge", difficulty, dealId) : null;
  const moves = parseMoves(parsed.data.moves);
  if (!difficulty || !deal || !moves) return { error: "invalid" };
  if (!(await checkRateLimit("gameMergeCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "merge");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "merge")) return { error: "locked" };
  const expected = { userId: user.id, game: "merge" as const, dealId, steps: moves.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedMergeGame(difficulty, deal.seed, moves)) return { error: "not_solved" };
  return recordClear(user.id, "merge", dealId);
}

/** The next solo Four in a Row deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadFourDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameFourDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "fourInARow", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Four in a Row "cleared" claim: its deal's ticket must be this person's, unexpired and old enough for
 * this many discs (else "check_failed"); then the player's columns are replayed against the level's computer from the
 * deal's seed (the same deterministic opponent the board ran) and accepted only if every disc is legal and the last one
 * makes the player's four in a row. Bounded CPU: at most 21 player discs, each answered by one computer move (the
 * Expert search looks FOUR_EXPERT_DEPTH moves ahead on a 7 x 6 board). A first clear is recorded once.
 */
export async function submitFourGame(input: { dealId: string; moves: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = fourSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("fourInARow", difficulty, dealId) : null;
  const columns = parseColumns(parsed.data.moves);
  if (!difficulty || !deal || !columns) return { error: "invalid" };
  if (!(await checkRateLimit("gameFourCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "fourInARow");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "fourInARow")) return { error: "locked" };
  const expected = { userId: user.id, game: "fourInARow" as const, dealId, steps: columns.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedFourGame(difficulty, deal.seed, columns)) return { error: "not_solved" };
  return recordClear(user.id, "fourInARow", dealId);
}

/** The next solo Chess deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadChessDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameChessDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "chess", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Chess "cleared" claim (the player, White, checkmated the computer): its deal's ticket must be this
 * person's, unexpired and old enough for this many moves (else "check_failed"); then the player's moves are replayed
 * against the level's computer from the deal's seed (the same deterministic, node-budgeted opponent the board ran,
 * src/lib/games/chess/bot.ts) and accepted only if every move is legal and the last one checkmates. Bounded CPU: at
 * most CHESS_SOLO_MAX_PLAYER_MOVES player moves (Zod, 60), each answered by one search capped by its level's node budget
 * (measured on the dev machine: ~23 ms average per Expert answer, so ~1.4 s for the longest claim; games-chess.test.ts
 * guards a bound), the page's maxDuration (app/games/page.tsx) and the lowest limiter of the checks (gameChessCheck). A first clear is recorded once.
 */
export async function submitChessGame(input: { dealId: string; moves: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = chessSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("chess", difficulty, dealId) : null;
  const moves = parseUciList(parsed.data.moves);
  if (!difficulty || !deal || !moves || moves.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gameChessCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "chess");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "chess")) return { error: "locked" };
  const expected = { userId: user.id, game: "chess" as const, dealId, steps: moves.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedChessGame(difficulty, deal.seed, moves)) return { error: "not_solved" };
  return recordClear(user.id, "chess", dealId);
}

/** The next solo Pool deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadPoolDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gamePoolDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "pool", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Pool "cleared" claim (the player potted the 8 legally against the computer): its deal's ticket must be
 * this person's, unexpired and old enough for this many shots (else "check_failed"); then the player's shots (angle,
 * strength, spin and any cue-ball placement, as integers) are replayed through the same deterministic physics and rules
 * (src/lib/games/cue/) against the level's computer from the deal's seed (the rack and every computer shot are worked
 * out again here, never taken from the browser) and accepted only if every shot is allowed when it is taken and the
 * game ends with the player taking it. Bounded CPU: at most CUE_SOLO_MAX_PLAYER_SHOTS player shots (Zod), each answered
 * by computer shots that each try a fixed number of simulations (cue/bot.ts CUE_BOT_SIMS) of at most SIM_MAX_STEPS
 * steps; the measured worst case is guarded by games-cue.test.ts and the page's maxDuration (app/games/page.tsx). A
 * first clear is recorded once.
 */
export async function submitPoolGame(input: { dealId: string; shots: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = poolSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("pool", difficulty, dealId) : null;
  const shots = parseShotList(parsed.data.shots);
  if (!difficulty || !deal || !shots || shots.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gamePoolCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "pool");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "pool")) return { error: "locked" };
  const expected = { userId: user.id, game: "pool" as const, dealId, steps: shots.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedCueGame("pool", difficulty, deal.seed, shots)) return { error: "not_solved" };
  return recordClear(user.id, "pool", dealId);
}

/** The next solo Snooker deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadSnookerDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameSnookerDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "snooker", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Snooker "cleared" claim (the player potted the final black legally against the computer): the same
 * ticket check and the same kind of replay as submitPoolGame, with Snooker's rules (cue/rules.ts). A first clear is
 * recorded once.
 */
export async function submitSnookerGame(input: { dealId: string; shots: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = snookerSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("snooker", difficulty, dealId) : null;
  const shots = parseShotList(parsed.data.shots);
  if (!difficulty || !deal || !shots || shots.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gameSnookerCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "snooker");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "snooker")) return { error: "locked" };
  const expected = { userId: user.id, game: "snooker" as const, dealId, steps: shots.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedCueGame("snooker", difficulty, deal.seed, shots)) return { error: "not_solved" };
  return recordClear(user.id, "snooker", dealId);
}

/** The next solo Word Tiles deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadWordTilesDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameWordTilesDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "wordTiles", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Word Tiles "cleared" claim (the game ended by its rules with the player's total higher than the
 * computer's): its deal's ticket must be this person's, unexpired and old enough for this many turns (else
 * "check_failed"); then the player's turns (placements, swaps, passes as tokens) are replayed from the deal's seed with
 * the board's own rules, every word checked against the same dictionary the board uses (word-tiles/dictionary-server.ts)
 * and every computer turn worked out again here (word-tiles/bot.ts, its level's fixed effort budget, never a clock), and
 * accepted only if every turn is legal and the finished game is the player's. Bounded CPU: at most
 * WT_SOLO_MAX_PLAYER_TURNS player turns (Zod), each answered by one budgeted search (games-word-tiles.test.ts and
 * word-tiles/solo.test.ts guard the measured bound; the page's maxDuration, app/games/page.tsx). A first clear is
 * recorded once.
 */
export async function submitWordTilesGame(input: { dealId: string; moves: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = wordTilesSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("wordTiles", difficulty, dealId) : null;
  const moves = parseMoveList(parsed.data.moves);
  if (!difficulty || !deal || !moves || moves.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gameWordTilesCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "wordTiles");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "wordTiles")) return { error: "locked" };
  const expected = { userId: user.id, game: "wordTiles" as const, dealId, steps: moves.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedWordTilesGame(difficulty, deal.seed, moves, wordTilesDictionary())) return { error: "not_solved" };
  return recordClear(user.id, "wordTiles", dealId);
}

/** The next solo Penalty Shootout deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadSoccerDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameSoccerDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "soccer", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Penalty Shootout "cleared" claim (the player took the shootout: more goals than the computer once it
 * ended by its rules; a draw at the sudden-death cap is not a clear): its deal's ticket must be this person's, unexpired
 * and old enough for this many kicks (else "check_failed"); then the player's choices (one per kick: an aim cell, power
 * and curl when kicking, a keeper zone when in goal, all small integers) are replayed from the deal's seed through the
 * same deterministic resolver (src/lib/games/soccer/resolver.ts: integer-only, seeded, no clock) against the level's
 * computer, every computer choice worked out again here from the player's EARLIER choices only (soccer/bot.ts), and
 * accepted only if every choice is allowed when it comes and the shootout ends with the player taking it. Bounded CPU:
 * at most SOCCER_SOLO_MAX_PLAYER_CHOICES choices (Zod, 20), each a few integer loops (soccer/solo.test.ts guards the
 * replay time). A first clear is recorded once.
 */
export async function submitSoccerGame(input: { dealId: string; choices: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = soccerSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("soccer", difficulty, dealId) : null;
  const choices = parseChoiceList(parsed.data.choices);
  if (!difficulty || !deal || !choices || choices.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gameSoccerCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "soccer");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "soccer")) return { error: "locked" };
  const expected = { userId: user.id, game: "soccer" as const, dealId, steps: choices.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedSoccerGame(difficulty, deal.seed, choices)) return { error: "not_solved" };
  return recordClear(user.id, "soccer", dealId);
}

/** The next solo Ghost Racing deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadRacingDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameRacingDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "racing", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Ghost Racing "cleared" claim (the run finished ahead of the deal's computer ghost): its deal's ticket
 * must be this person's, unexpired and old enough for this many TICKS (a run of T ticks took at least T / 60 seconds of
 * real driving; DEAL_MS_PER_STEP.racing is 16 ms a tick, plus DEAL_MIN_PLAY_MS; else "check_failed"); then the run's input
 * stream (one quantised steer + pedal per tick, run-length encoded: src/lib/games/racing/inputs.ts) is replayed through
 * the same integer-only simulation the board ran (racing/sim.ts) and accepted only if it finishes every lap, checkpoints
 * in order, exactly on its last tick, in fewer ticks than the deal's computer ghost, which is driven again here from the
 * deal's seed (racing/ai.ts); a run steered entirely by the assisted-run controller is refused ("assisted"), and so is
 * steering the board's controls can't produce or that changes too often (check_failed). Bounded CPU: at most RACING_MAX_STREAM_CHARS characters and RACING_MAX_TICKS ticks (Zod and
 * the decoder), one simulated run plus one computer run (measured on the dev machine: ~26 ms for the worst case;
 * racing/solo.test.ts guards it). A first clear is recorded once.
 */
export async function submitRacingGame(input: { dealId: string; inputs: string; ticket: string }): Promise<ClearResult | { error: "assisted" }> {
  const user = await requireVerifiedUser();
  const parsed = racingSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("racing", difficulty, dealId) : null;
  const symbols = decodeInputs(parsed.data.inputs);
  if (!difficulty || !deal || !symbols) return { error: "invalid" };
  if (!(await checkRateLimit("gameRacingCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "racing");
  // A level still locked for this person can't be cleared, however valid the run.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "racing")) return { error: "locked" };
  const expected = { userId: user.id, game: "racing" as const, dealId, steps: symbols.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  // One replay decides it (racing/check.ts): a run steered entirely by the assisted-run controller never counts
  // ("assisted"); steering the board's controls can't produce, or changing more than STEER_CHANGES_PER_SECOND_MAX times
  // a second, is refused like a failed check (raises the bar against streams searched offline; it doesn't remove it).
  const verdict = racingClearVerdict(difficulty, deal.seed, parsed.data.inputs);
  if (verdict === "assisted") return { error: "assisted" };
  if (verdict === "not_human") return { error: "check_failed" };
  if (verdict !== "cleared") return { error: "not_solved" };
  return recordClear(user.id, "racing", dealId);
}

/** The next solo Tic-Tac-Toe deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadTicTacToeDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameTicTacToeDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "ticTacToe", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Tic-Tac-Toe "cleared" claim: its deal's ticket must be this person's, unexpired and old enough for this
 * many marks (else "check_failed"); then the player's squares are replayed on that level's board against the level's
 * computer from the deal's seed (the same deterministic opponent the board ran, src/lib/games/tictactoe/ai.ts) and
 * accepted only if every square is legal and the last one makes the player's line. Bounded CPU: at most 13 player
 * squares, each answered by one computer move (the Expert search is capped by a node budget, TTT_EXPERT_SEARCH, never a
 * clock). A first clear is recorded once.
 */
export async function submitTicTacToeGame(input: { dealId: string; moves: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = ticTacToeSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("ticTacToe", difficulty, dealId) : null;
  const cells = difficulty ? parseCells(parsed.data.moves, TTT_VARIANTS[difficulty]) : null;
  if (!difficulty || !deal || !cells) return { error: "invalid" };
  if (!(await checkRateLimit("gameTicTacToeCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "ticTacToe");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "ticTacToe")) return { error: "locked" };
  const expected = { userId: user.id, game: "ticTacToe" as const, dealId, steps: cells.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedTicTacToeGame(difficulty, deal.seed, cells)) return { error: "not_solved" };
  return recordClear(user.id, "ticTacToe", dealId);
}

/** The next Jigsaw deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadJigsawDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameJigsawDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "jigsaw", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a Jigsaw "finished" claim: its deal's ticket must be this person's, unexpired and old enough for this many
 * placements (every piece put on the board, fitting or not; else "check_failed"); then the placements are replayed from
 * the deal's seed (which piece belongs where comes from the seed alone, src/lib/games/jigsaw/rules.ts) and accepted only
 * if every one is legal and the list ends with every piece in its own space. Bounded CPU: at most JIGSAW_MAX_PLACEMENTS
 * placements, each a few array writes. The picture is never sent or stored: it is drawn from the same seed. A first
 * finish is recorded once.
 */
export async function submitJigsawGame(input: { dealId: string; placements: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = jigsawSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("jigsaw", difficulty, dealId) : null;
  const placements = parsePlacements(parsed.data.placements);
  if (!difficulty || !deal || !placements) return { error: "invalid" };
  if (!(await checkRateLimit("gameJigsawCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "jigsaw");
  // A level still locked for this person can't be finished, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "jigsaw")) return { error: "locked" };
  const expected = { userId: user.id, game: "jigsaw" as const, dealId, steps: placements.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isCompletedJigsaw(difficulty, deal.seed, placements)) return { error: "not_solved" };
  return recordClear(user.id, "jigsaw", dealId);
}

/** The next Blackjack deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadBlackjackDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameBlackjackDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "blackjack", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a Blackjack "round taken" claim: its deal's ticket must be this person's, unexpired and old enough for this
 * many decisions (else "check_failed"); then the round is dealt again from the deal's seed (the same shoe the board
 * dealt, src/lib/games/blackjack/rules.ts) and the decisions applied in order; accepted only if every one is legal where
 * it comes, none is left over, and the round ends with the player taking it. Nothing is staked or kept: a round is just
 * cleared or not. Bounded CPU: at most BJ_MAX_DECISIONS decisions and BJ_MAX_HANDS hands. A first clear is recorded once.
 */
export async function submitBlackjackGame(input: { dealId: string; decisions: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = blackjackSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("blackjack", difficulty, dealId) : null;
  const decisions = parseDecisions(parsed.data.decisions);
  if (!difficulty || !deal || !decisions) return { error: "invalid" };
  if (!(await checkRateLimit("gameBlackjackCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "blackjack");
  // A level still locked for this person can't be cleared, however valid the round.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "blackjack")) return { error: "locked" };
  const expected = { userId: user.id, game: "blackjack" as const, dealId, steps: decisions.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedBlackjackRound(difficulty, deal.seed, parsed.data.decisions)) return { error: "not_solved" };
  return recordClear(user.id, "blackjack", dealId);
}

/** The next solo Bowling deal at `difficulty` (after `afterId` when given), if that level is open for this person. */
export async function loadBowlingDeal(input: { difficulty: GameDifficulty; afterId?: string | null }): Promise<DealResult> {
  const user = await requireVerifiedUser();
  const parsed = gameDealRequestSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameBowlingDeal", user.id))) return { error: "rate_limited" };
  return nextDealFor(user.id, "bowling", parsed.data.difficulty, parsed.data.afterId);
}

/**
 * Checks a solo Bowling "game taken" claim: its deal's ticket must be this person's, unexpired and old enough for this
 * many throws (else "check_failed"); then the game is replayed from the deal's seed: the person's aimed throws in order,
 * each released with the same seeded wobble and rolled through the same lane physics (src/lib/games/bowling/physics.ts),
 * with the level's computer throwing its frames in between (bowling/bot.ts, deterministic for the seed); accepted only
 * if every throw comes while the game is going, none is left over, and after ten frames each the person's total is
 * higher. Bounded CPU: at most BOWLING_SOLO_MAX_ROLLS throws a side, each a capped simulation (SIM_MAX_STEPS steps).
 * The totals are worked out here and never stored. A first clear is recorded once.
 */
export async function submitBowlingGame(input: { dealId: string; rolls: string; ticket: string }): Promise<ClearResult> {
  const user = await requireVerifiedUser();
  const parsed = bowlingSubmitSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { dealId, ticket } = parsed.data;
  const difficulty = difficultyOfPuzzleId(dealId);
  const deal = difficulty ? dealView("bowling", difficulty, dealId) : null;
  const rolls = parseRolls(parsed.data.rolls, BOWLING_SOLO_MAX_ROLLS);
  if (!difficulty || !deal || !rolls || rolls.length === 0) return { error: "invalid" };
  if (!(await checkRateLimit("gameBowlingCheck", user.id))) return { error: "rate_limited" };
  const clearedIds = await loadClearedPuzzleIds(user.id, "bowling");
  // A level still locked for this person can't be cleared, however valid the game.
  if (!isDifficultyUnlocked(difficulty, clearedCounts(clearedIds), "bowling")) return { error: "locked" };
  const expected = { userId: user.id, game: "bowling" as const, dealId, steps: rolls.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  if (!isClearedBowlingGame(difficulty, deal.seed, parsed.data.rolls)) return { error: "not_solved" };
  return recordClear(user.id, "bowling", dealId);
}
