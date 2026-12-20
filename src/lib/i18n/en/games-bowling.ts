/**
 * Bowling in the Games hub (Phase 10): ten-pin bowling against the computer (three levels), for two to four players
 * on one device, or with someone (Bowling online: `together`). It is the fourth deliberate carve-out from "no points" (games-guards.test.ts scans `bowling` with the
 * Word Tiles list): pins and a game's total decide one game, so this area may say "pins", "total" and "points" for the
 * game in front of the players, and say who took THAT game (owner decision: a standard scoresheet, the result of one
 * game only). Never ranks, records, best/high scores, prizes, streaks or anything added up across games. The person's
 * own highest total per level is "your highest total", shown only to them and kept only on their device.
 * Left and right are always as the bowler sees the lane. Pins are numbered 1 (front) to 10 (back right).
 * Placeholders: {name} "You", "Computer" or "Player 2", {names} a list of them, {n} a number, {pins} a list of pin
 * numbers, {who} whose turn, {you} / {computer} this game's totals, {level} / {next} difficulty names, # the count.
 */
export const bowlingEn = {
  modeLabel: "Play",
  modes: {
    solo: "Against the computer",
    pass: "Two to four players, one device",
    together: "With someone",
  },
  soloIntro: "Bowl ten frames against the computer, taking turns frame by frame. Finish with a higher total than the computer to clear the game.",
  levelRules: {
    beginner: "Beginner: the computer's throws wander quite a lot.",
    intermediate: "Intermediate: the computer keeps a steadier line.",
    expert: "Expert: the computer finds the pocket most of the time.",
  },
  rulesTitle: "How to play",
  howTo:
    "Choose where to stand, the aim, the power and the curve, then roll. Every throw wobbles a little, and harder throws wobble more. The pocket, just right of the front pin, is the best place to hit: a ball that curves gently into it knocks the most pins down.",
  scoringHelp:
    "Each frame you get two balls to knock down all ten pins. All ten with the first ball is a strike (X): that frame counts 10 plus your next two balls. All ten with both balls is a spare (/): 10 plus your next ball. In the tenth frame a strike or a spare earns the extra balls. A perfect game is 300.",
  you: "You",
  computer: "Computer",
  turn: {
    you: "Your turn to bowl",
    computer: "The computer is bowling",
  },
  toBowl: "{name}, your turn to bowl",
  laneLabel: "Bowling lane. {who}.",
  loadingLane: "Setting up the lane…",
  flatNotice: "Showing the flat lane, seen from above (this device can't show the 3D view). Everything plays the same.",
  skip: "Skip to the next turn",
  controls: {
    pointerHint: "Tap or drag on the lane to aim the throw there, or use the sliders.",
    positionLabel: "Stand",
    positionCentre: "in the middle",
    positionLeft: "{n} cm left of the middle",
    positionRight: "{n} cm right of the middle",
    aimLabel: "Aim",
    aimStraight: "straight down the lane",
    aimLeft: "{n}° to the left",
    aimRight: "{n}° to the right",
    powerLabel: "Power",
    powerValue: "{n} out of 100",
    powerHint: "Harder throws hit harder but wobble more.",
    curveLabel: "Curve",
    curveNone: "none, a straight ball",
    curveLeft: "hooks left, strength {n}",
    curveRight: "hooks right, strength {n}",
    roll: "Roll",
    keyboardHint: "On a keyboard: the arrow keys change a slider, Enter in any slider rolls the ball.",
  },
  sheet: {
    caption: "Scoresheet for this game",
    player: "Bowler",
    frame: "Frame {n}",
    total: "Total",
    up: "bowling now",
    strike: "strike",
    spare: "spare",
    none: "no pins",
    pending: "total not known yet",
    runningTotal: "running total {n}",
    notYet: "not bowled yet",
  },
  announce: {
    strike: "{name}: strike! All ten pins down.",
    spare: "{name}: spare! The rest of the pins are down.",
    gutter: "{name}: in the gutter, no pins down.",
    none: "{name}: no pins down.",
    down: "{name}: {n} down.",
    left: "Still standing: pins {pins}.",
  },
  ownBest: "Your highest total on this level: {n}.",
  ownBestNone: "Finish a game on this level to see your highest total here.",
  ownBestNote: "Only you see this, and it stays on this device.",
  lockReason: "one: Clear # more {level} game to open {next}. | other: Clear # more {level} games to open {next}.",
  clearedCount: "one: You've cleared # {level} game. | other: You've cleared # {level} games.",
  restored: "Picked up where you left off on this device.",
  alreadyCleared: "You've cleared this game before. Playing it again is just for fun.",
  checking: "Checking your game…",
  clearedTitle: "Game cleared!",
  clearedBody: "You finished with {you}, the computer with {computer}. This game is yours.",
  clearedAgainBody: "Cleared again. This game was already cleared, so it counts once.",
  computerTitle: "The computer took this game",
  computerBody: "You finished with {you}, the computer with {computer}. Try a new game.",
  tieTitle: "All square",
  tieBody: "You both finished with {you}. A tie clears nothing, so try a new game.",
  newGame: "New game",
  skipConfirm: "Start a new game? The frames bowled in this one will be lost.",
  sound: {
    label: "Sound",
    on: "Sound effects are on. Tap to turn them off.",
    off: "Sound effects are off. Tap to turn them on.",
  },
  keepPlaying: "Keep bowling",
  retry: "Check my game again",
  loading: "Setting up the pins…",
  errors: {
    invalid: "That game couldn't be set up. Try a new game.",
    not_solved: "This game couldn't be confirmed as cleared. Try a new game.",
  },
  pass: {
    intro:
      "Pass the phone around: each player bowls their whole frame, then hands over. The scoresheet shows everyone's frames for this game only. Nothing is saved or sent, and these games never open levels.",
    howMany: "How many players?",
    playersCount: "{n} players",
    player: "Player {n}",
    start: "Start the game",
    handTo: "Pass the phone to {name}",
    handToHint: "Hand it over, then tap below when you're ready to bowl.",
    ready: "I'm {name}, ready to bowl",
    overTitle: "Ten frames done",
    takes: "{name} takes this game with {n}.",
    shared: "{names} share this game with {n} each.",
    nothingKept: "That's this game's result. Nothing is kept once you leave.",
    again: "Play again",
    change: "Change players",
    quit: "End this game",
  },
  // Bowling online (part 2): two people, one game decided on the server. The shared invite/list/series words are
  // games.four.together; these are Bowling's own. {name} the other player, {you} / {them} this game's two totals.
  together: {
    intro:
      "Bowl against one of your connections or someone from one of your Circles or Collabs, for a single game or a best of three. Each of you bowls a whole frame in turn, and the higher total after ten frames takes that game; equal totals are a draw. The person you invite bowls first; each time you play again, the first ball passes to the other player. Only how each game ended is shown, and in a best of three how many of its games each of you took: nothing else is added up or compared, and playing together never changes your solo totals or unlocks your solo levels.",
    fairNote: "Every throw has a small random wobble that our server adds, so nobody can cheat. The lane shows where your ball really went.",
    youFirst: "You bowl first in this game.",
    themFirst: "{name} bowls first in this game.",
    frame: "Frame {n} of 10",
    rolling: "The ball is rolling…",
    illegalThrow: "That throw couldn't be played. Try again.",
    // Quick game (the inviter's other format): {n} the throws each (3), {total} likewise.
    formatLabel: "Type of game",
    formatFull: "Full game",
    formatFullAbout: "Ten frames each, with strikes and spares.",
    formatQuick: "Quick game",
    formatQuickAbout: "{n} throws each, every one at a full rack. Always a single game.",
    quickBadge: "Quick game · {n} throws each",
    quickRules: "In a quick game you each get three throws, taking turns, and every throw starts at a full rack of ten pins. The pins you knock down are added up: the higher total takes the game, and equal totals are a draw (there is no roll-off). A quick game is always a single game, never a best of three.",
    throwOf: "Throw {n} of {total}",
    throwHeader: "Throw {n}",
    quickCaption: "Pins per throw in this quick game",
    result: {
      you: "You finished with {you}, {name} with {them}. This game is yours.",
      them: "{name} finished with {them}, you with {you}. This game is theirs.",
      draw: "You both finished with {you}. This game is a draw.",
    },
  },
};
