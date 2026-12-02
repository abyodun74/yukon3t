/**
 * Lost in Translation (src/lib/lost-in-translation.ts): the 1:1 chat's cooperative word game, its composer button, the
 * card in the chat and the game sheet. LostInTranslationTextProvider (src/components/lost-in-translation-text.tsx)
 * hands it to the client components; `cardMessage` is also the card message's text (what the inbox preview and the
 * partner's notification show). The concepts' own wording (clues and answers) is not here: it is server-only
 * (src/lib/lost-in-translation/text), so each player gets only their own clues.
 * Wording rules (lost-in-translation.test.ts): progress is shared, so no scores, points, ranks, races or winners.
 */
export const lostInTranslationEn = {
  name: "Lost in Translation",
  composerButton: "Play Lost in Translation",
  cardMessage: "Let's play Lost in Translation! Open the game card in our chat to see your clues.",
  card: {
    open: "Open the game",
    status: {
      OPEN: "Level {level}, round {round} of 3",
      COMPLETED: "Level {level} finished together",
      ENDED: "This game has ended",
    },
  },
  levels: {
    l1: "Everyday objects",
    l2: "Big ideas",
    l3: "Idioms",
    l4: "Proverbs",
    l5: "False friends",
  },
  sheet: {
    close: "Close",
    loading: "Loading the game…",
    progress: "Level {level}: {levelName}. Round {round} of 3.",
    yourClues: "Your clues",
    cluesNote: "Your partner sees different clues, in their own language. Share yours in the chat and ask for theirs.",
    answerLabel: "Your answer, together",
    answerHint: "Any of the app's languages works. Capitals, accents and spaces don't matter.",
    submit: "Check",
    checking: "Checking…",
    wrong: "Not this one. Compare clues in the chat and try again.",
    solved: "Found it together: {word}. The next round is open.",
    completed: "Found it together: {word}. You finished level {level} together!",
    nextLevel: "Your next game starts at level {level}.",
    lastLevel: "You've reached the last level together, and new games keep playing it.",
    foundHeading: "Found together in this game",
    ended: "This game has ended. Your shared level is kept.",
    playAgain: "Start a new game",
    starting: "Starting…",
    endGame: "End this game",
    endConfirm: "End this game for both of you? Your shared level is kept.",
    endYes: "End the game",
    endNo: "Keep playing",
  },
  celebration: {
    title: "Congratulations!",
    unlocked: "You've unlocked level {level} together: {levelName}.",
    complete: "You've finished the last level together! New games keep playing it.",
    mute: "Mute the applause",
    unmute: "Turn the applause on",
    close: "Close",
  },
  howTo: {
    heading: "How to play",
    clues: "Each round hides one word or idea. You get three clues in your language, and your partner gets three different ones in theirs.",
    talk: "Neither of you can solve it alone: share your clues in the chat. Reading the chat in another language helps.",
    answer: "Either of you can answer, in any of the app's languages. A right answer completes the round for both of you.",
    pace: "Three rounds make a level, and you move up together. There's no clock and no rush.",
    dismiss: "Got it",
    show: "How to play",
  },
  errors: {
    invalid: "Type an answer first.",
    rate_limited: "That's a lot of tries for now. Talk it over in the chat and try again in a while.",
    unavailable: "This game is only for two connected people in a one-to-one chat.",
    not_found: "This game isn't available any more.",
    hidden_locked: "This chat is locked. Unlock your hidden chats to play.",
    secret_chat: "Lost in Translation isn't available in secret chats.",
    already_open: "You two already have a game going. Here it is.",
    stale: "Your partner just moved the game on. Here's where it stands now.",
    other: "Something went wrong. Try again.",
  },
};
