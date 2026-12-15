/**
 * Blackjack in the Games hub (Phase 10): a card game against the dealer, solo, personal progress only.
 * NOTHING IS STAKED, and the wording never suggests otherwise (games-guards.test.ts bans gambling words in all nine
 * languages: no bets, wagers, chips, stakes, cash, payouts, casinos, jackpots or odds; and the usual Games hub bans on
 * scores, points, ranks, prizes and "you win"). A hand is simply yours, the dealer's or a tie; a round is first to a number
 * of hands. "Double" is the move (one more card, and the hand counts twice), never "double down".
 * Placeholders: {value} / {suit} a card's value (Ace, Two ... King) and suit in words (never the word "rank", which the
 * Games hub bans), {card} / {first} / {second} / {up} a card's name,
 * {total} / {you} / {dealer} hand totals, {need} / {dealerNeed} hands needed, {move} a move's name, {level} / {next}
 * difficulty names, # the count in a plural.
 */
export const blackjackEn = {
  howTo:
    "Get closer to 21 than the dealer without going over. Number cards count as their number, pictures as 10, and an ace as 1 or 11, whichever helps. The dealer shows one card and keeps one face down, then draws until reaching 17.",
  roundRule: "A round is first to {need} hands. Take {need} hands before the dealer takes {dealer} to clear it.",
  levelRules: {
    beginner: "Beginner: one deck, the dealer stops on every 17, and a suggested move is shown on every hand.",
    intermediate: "Intermediate: one deck, the dealer stops on every 17, and you play without suggestions.",
    expert: "Expert: a shoe of six decks, the dealer draws on a soft 17 (an ace counted as 11), and you need four hands before the dealer's three.",
  },
  actionsHelp:
    "Hit takes another card. Stand keeps your hand as it is. Double, on your first two cards only, takes exactly one more card and makes the hand count twice, either way.",
  keyboardHint: "On a keyboard: H to hit, S to stand, D to double.",
  table: "Card table",
  tally: "You {you} of {need} · Dealer {dealer} of {dealerNeed}",
  dealerHand: "Dealer's hand",
  yourHand: "Your hand",
  totalLabel: "Total {total}",
  softTotal: "Total {total} (ace counted as 11)",
  hiddenCard: "Face-down card",
  card: "{value} of {suit}",
  ranks: {
    ace: "Ace",
    two: "Two",
    three: "Three",
    four: "Four",
    five: "Five",
    six: "Six",
    seven: "Seven",
    eight: "Eight",
    nine: "Nine",
    ten: "Ten",
    jack: "Jack",
    queen: "Queen",
    king: "King",
  },
  suits: {
    spades: "spades",
    hearts: "hearts",
    diamonds: "diamonds",
    clubs: "clubs",
  },
  suitLetters: {
    spades: "S",
    hearts: "H",
    diamonds: "D",
    clubs: "C",
  },
  moves: {
    h: "Hit",
    s: "Stand",
    d: "Double",
  },
  hint: "Suggested move: {move}",
  nextHand: "Next hand",
  seeRound: "See how the round ended",
  handResult: {
    player: "This hand is yours.",
    dealer: "This hand goes to the dealer.",
    tie: "A tie: this hand counts for nobody.",
  },
  doubledNote: "You doubled, so this hand counts twice.",
  how: {
    bothNatural: "You both have 21 with two cards.",
    playerNatural: "Blackjack! 21 with your first two cards.",
    dealerNatural: "The dealer has 21 with two cards.",
    playerBust: "Over 21: your hand is bust.",
    dealerBust: "The dealer went over 21.",
    compare: "Your {you} against the dealer's {dealer}.",
  },
  announce: {
    newHand: "New hand. You have {first} and {second}, total {total}. The dealer shows {up}.",
    youDrew: "You drew {card}. Total {total}.",
    dealerReveals: "The dealer turns over {card}: total {total}.",
    dealerDrew: "The dealer draws {card}: total {total}.",
    checking: "Checking your round…",
  },
  lockReason: "one: Clear # more {level} round to open {next}. | other: Clear # more {level} rounds to open {next}.",
  clearedCount: "one: You've cleared # {level} round. | other: You've cleared # {level} rounds.",
  alreadyCleared: "You've cleared this round before. Playing it again is just for fun.",
  clearedTitle: "Round cleared!",
  clearedBody: "You took {need} hands before the dealer did.",
  clearedAgainBody: "Cleared again. This round was already cleared, so it counts once.",
  dealerTitle: "The dealer took this round",
  dealerBody: "The dealer reached {dealer} hands first. Try a new round.",
  unfinishedTitle: "That's a long round",
  unfinishedBody: "This round reached the most hands one round can have, and nobody got there. Try a new round.",
  newGame: "New round",
  skipConfirm: "Start a new round? The hands played in this one will be lost.",
  keepPlaying: "Keep playing",
  retry: "Check my round again",
  loading: "Shuffling…",
  nothingStaked: "Nothing rides on a hand: there is nothing to buy, collect or keep. It's just you and the cards.",
  errors: {
    invalid: "That round couldn't be dealt. Try a new round.",
    not_solved: "This round couldn't be confirmed as cleared. Try a new round.",
  },
};
