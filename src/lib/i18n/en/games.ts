/**
 * The Games hub (/games, src/components/games/): the game picker, the difficulty levels and the Sudoku board.
 * GamesTextProvider (src/components/games/games-text.tsx) hands it to the client components. Puzzle data is not here:
 * the puzzles and their solutions are server-only (src/lib/games/sudoku/bank.ts).
 * Wording rules (games-wording.test.ts): puzzles are personal progress, so no scores, points, ranks, leaderboards,
 * winners, prizes, streaks or races, and nothing suggests anyone else sees it.
 * Placeholders: {level} / {next} are difficulty names, {row} / {col} / {digit} numbers, # the count in a plural.
 */
export const gamesEn = {
  title: "Games",
  intro: "Puzzles to enjoy at your own pace. Your progress is yours alone: nobody else sees it.",
  gameLabel: "Game",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Level",
  difficulties: {
    beginner: "Beginner",
    intermediate: "Intermediate",
    expert: "Expert",
  },
  lockedLevel: "{level}, locked",
  lockReason:
    "one: Clear # more {level} puzzle to open {next}. | other: Clear # more {level} puzzles to open {next}.",
  clearedCount: "one: You've cleared # {level} puzzle. | other: You've cleared # {level} puzzles.",
  verifyFirst: "Verify your account to play. You can do it from Settings.",
  loading: "Loading puzzle…",
  sudoku: {
    howTo: "Fill every row, every column and every 3 × 3 box with the digits 1 to 9, each digit once.",
    keyboardHint: "On a keyboard: arrow keys move, 1 to 9 fills a cell, Backspace clears it, N turns notes on or off.",
    board: "Sudoku board",
    position: "Row {row}, column {col}",
    cellGiven: "{position}, {digit}, part of the puzzle",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, empty",
    cellNotes: "{position}, empty, notes {notes}",
    cellConflict: "{label}, breaks a rule",
    pad: "Number pad",
    enterDigit: "Enter {digit}",
    noteDigit: "Note {digit}",
    notes: "Notes",
    erase: "Erase",
    undo: "Undo",
    check: "Check",
    nextPuzzle: "Next puzzle",
    startOver: "Start over",
    skipConfirm: "Move on to the next puzzle? What you've filled in on this one will be cleared.",
    keepPlaying: "Keep playing",
    alreadyCleared: "You've cleared this puzzle before. Playing it again is just for fun.",
    restored: "Picked up where you left off on this device.",
    conflictLegend: "Cells with a dotted red outline and a ! break a rule.",
    solvedTitle: "Solved!",
    solvedBody: "Every row, column and box is complete. Nicely done.",
    solvedAgainBody: "Solved again. This puzzle was already cleared, so it counts once.",
    announce: {
      entered: "{digit} in row {row}, column {col}",
      erased: "Cleared row {row}, column {col}",
      noteOn: "Note {digit} added in row {row}, column {col}",
      noteOff: "Note {digit} removed in row {row}, column {col}",
      notesOn: "Notes on",
      notesOff: "Notes off",
      given: "That number is part of the puzzle.",
      undone: "Undone",
      nothingToUndo: "Nothing to undo",
      noConflicts: "No rule is broken so far.",
      conflicts:
        "one: # cell breaks a rule. It's marked with a dotted red outline. | other: # cells break a rule. They're marked with a dotted red outline.",
      fullWithConflicts: "Every cell is filled, but some numbers clash. Use Check to see where.",
      checking: "Checking your board…",
    },
  },
  celebration: {
    title: "Congratulations!",
    unlocked: "You've unlocked {level}.",
    mute: "Mute the applause",
    unmute: "Turn the applause on",
    close: "Close",
  },
  errors: {
    invalid: "That puzzle couldn't be loaded. Try another one.",
    locked: "That level isn't open yet.",
    rate_limited: "That's a lot of checks for now. Take a short break and try again.",
    not_solved: "Something on the board doesn't match the puzzle yet. Use Check to look for clashes.",
    other: "Something went wrong. Try again.",
  },
};
