/**
 * Cipher Quest (src/lib/circle-quest.ts): the Circle page's Quest section. CircleQuestTextProvider
 * (src/components/circle-quest-text.tsx) hands it to the client component. The puzzles' own wording (stories and clue
 * shards) is not here: it is server-only (src/lib/circle-quest/text), so a shard reaches only the member holding it.
 * Wording rules (circle-quest.test.ts): progress is shared, so no scores, points, ranks, standings or races.
 */
export const circleQuestEn = {
  heading: "Cipher Quest",
  intro: "A chain of puzzles this Circle solves together, over days. Every member holds a different clue.",
  howTo: {
    heading: "How to play together",
    clues: "Each level has three clue shards, and you see only one of them. Other members of this Circle see the others.",
    share: "Post your shard in one of the Circle's channels and ask for the other two. No one can solve a level alone.",
    answer: "Anyone can enter the answer. When it's right, the next level opens for the whole Circle.",
    pace: "There's no clock and no rush: take your time and work it out together.",
    dismiss: "Got it",
    show: "How to play",
  },
  levelsCount: "one: # level | other: # levels",
  start: "Start the quest",
  starting: "Starting…",
  startNote: "Anyone in the Circle can start it. Progress is shared: once a level is solved, it's solved for everyone.",
  needsMembers:
    "one: The quest needs at least 3 members in this Circle. It has # member now. | other: The quest needs at least 3 members in this Circle. It has # members now.",
  paused:
    "Paused: the quest needs at least 3 members in this Circle. Your Circle's progress is kept, and the quest carries on as soon as there are 3 again.",
  level: "Level {level} of {count}",
  yourShard: "Your clue: shard {number} of 3",
  shardNote: "Two other members of this Circle see the other shards. Share yours in a channel and ask for theirs.",
  answerLabel: "Your Circle's answer",
  answerHint: "Only letters and digits count: capitals, accents and spaces don't matter.",
  submit: "Check answer",
  checking: "Checking…",
  wrong: "Not quite. Compare clues with your Circle and try again.",
  solved: "Solved together! The next level is open.",
  completed: "Solved together! Your Circle has finished the quest.",
  complete: "Quest complete: every level solved together.",
  solvedHeading: "Solved together so far",
  solvedAnswer: "Answer: {answer}",
  celebration: {
    title: "Congratulations!",
    unlocked: "You've unlocked level {level} of {count} together.",
    complete: "Your Circle has completed the quest together!",
    mute: "Mute the applause",
    unmute: "Turn the applause on",
    close: "Close",
  },
  errors: {
    invalid: "Type an answer first (letters and digits).",
    unavailable: "Only members of this Circle can play its quest.",
    rate_limited: "That's a lot of tries for now. Talk it over with your Circle and try again in a while.",
    not_enough_members: "The quest needs at least 3 members in this Circle.",
    paused: "The quest is paused until this Circle has at least 3 members again.",
    not_started: "The quest hasn't started yet.",
    stale: "Your Circle has already moved on. Here's where things stand now.",
    other: "Something went wrong. Try again.",
  },
};
