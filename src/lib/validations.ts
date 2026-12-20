import { z } from "zod";
import { MAX_AGE, MIN_AGE, feedCategoryValues, intentTagValues, reportReasonCategoryValues } from "@/lib/validation-constants";
import { TRANSLATION_BATCH_MAX, TRANSLATION_KINDS } from "@/lib/translation";
import { CALL_CAPTION_MAX_CHARS, CALL_CAPTION_MAX_SDP_CHARS } from "@/lib/call-captions";
import { AD_DURATION_OPTIONS } from "@/lib/ads";
import { SHARE_MAX_RECIPIENTS } from "@/lib/share-to-chats";
import { HIDDEN_PIN_PATTERN } from "@/lib/hidden-chats-rules";
import { COLLAB_CIRCLE_IDS_MAX } from "@/lib/collab-circle-invite";
import { CIRCLE_INVITE_MAX } from "@/lib/circle-invite";
import { CIRCLE_QUEST_ANSWER_MAX } from "@/lib/circle-quest";
import { LIT_ANSWER_MAX, LIT_ROUNDS } from "@/lib/lost-in-translation";
import { GAME_DIFFICULTIES, PUZZLE_ID_PATTERN } from "@/lib/games/progress";
import { MEMORY_LEVELS, MEMORY_MAX_FLIPS } from "@/lib/games/memory/rules";
import { MERGE_MAX_MOVES } from "@/lib/games/merge/rules";
import { DEAL_TICKET_MAX_LENGTH } from "@/lib/games/deals";
import { FOUR_SOLO_MAX_PLAYER_MOVES } from "@/lib/games/four/solo";
import { MATCH_GAMES, MATCH_MAX_MOVES } from "@/lib/games/matches";
import { CHESS_SOLO_MAX_PLAYER_MOVES, UCI_MOVE_PATTERN } from "@/lib/games/chess/rules";
import { SHOT_LIST_PATTERN, SHOT_TOKEN_MAX_LENGTH, SHOT_TOKEN_PATTERN } from "@/lib/games/cue/shot";
import { CUE_SOLO_MAX_PLAYER_SHOTS } from "@/lib/games/cue/solo";
import { WT_MOVE_TOKEN, WT_SOLO_MAX_PLAYER_TURNS, WT_TOKEN_MAX_LENGTH } from "@/lib/games/word-tiles/rules";
import { GROUP_MAX_INVITEES, GROUP_MAX_MOVES, GROUP_MIN_INVITEES } from "@/lib/games/word-tiles/group-match";
import { CHOICE_TOKEN } from "@/lib/games/soccer/shootout";
import { SOCCER_SOLO_MAX_PLAYER_CHOICES } from "@/lib/games/soccer/solo";
import { RACING_MAX_STREAM_CHARS, STREAM_PATTERN } from "@/lib/games/racing/inputs";
import { TRACK_KEYS } from "@/lib/games/racing/tracks";
import { TTT_MOVE_PATTERN } from "@/lib/games/tictactoe/rules";
import { TTT_SOLO_MAX_PLAYER_MOVES } from "@/lib/games/tictactoe/solo";
import { JIGSAW_MAX_PLACEMENTS } from "@/lib/games/jigsaw/rules";
import { BJ_DECISIONS_PATTERN, BJ_MAX_DECISIONS } from "@/lib/games/blackjack/rules";
import { ROLL_TOKEN_MAX_LENGTH, ROLL_TOKEN_PATTERN } from "@/lib/games/bowling/roll";
import { BOWLING_SOLO_MAX_ROLLS } from "@/lib/games/bowling/solo";
import { BOWLING_MATCH_FORMATS } from "@/lib/games/bowling/format";
import { APP_PLATFORMS, MESSAGE_MAX_LENGTH } from "@/lib/app-version";
import {
  POLL_DESCRIPTION_MAX,
  POLL_OPTION_TEXT_MAX,
  POLL_OPTIONS_MAX,
  POLL_QUESTION_MAX,
} from "@/lib/polls";
import { EVENT_BRING_ITEM_MAX_LENGTH, EVENT_CHANGE_REASON_MAX_LENGTH } from "@/lib/circle-events";
import { EVENT_ANNOUNCEMENT_MAX_LENGTH } from "@/lib/circle-event-organizer";
import { RSVP_STATUSES } from "@/lib/rsvp";
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_BODY_MIN,
  ANNOUNCEMENT_TITLE_MAX,
  ANNOUNCEMENT_TITLE_MIN,
  ANNOUNCEMENT_TRANSLATION_LOCALES,
  hasUntranslatedMarker,
  isAnnouncementTranslationLocale,
} from "@/lib/announcement-translations";
import { EVENT_REPEAT_FREQUENCIES } from "@/lib/event-recurrence";
import { FORWARD_MAX_RECIPIENTS } from "@/lib/message-forward";
import { POST_BACKGROUND_KEYS } from "@/lib/post-backgrounds";
import { POST_MUSIC_KEYS } from "@/lib/post-music";
import { SHOPPING_LIST_ITEM_MAX, SHOPPING_LIST_MAX_ITEMS } from "@/lib/shopping-list";
import {
  BIRTHDAY_AUDIENCE_VALUES,
  BIRTHDAY_EMOJIS,
  BIRTHDAY_PRESET_IDS,
  BIRTHDAY_WISH_TEXT_MAX,
} from "@/lib/birthdays";
import { CALL_QUICK_REPLY_CUSTOM_RAW_MAX, CALL_QUICK_REPLY_PRESET_IDS } from "@/lib/call-quick-reply";

// The plain constants live in the zod-free src/lib/validation-constants.ts so client components can import them
// without bundling zod; re-exported here for server code that reads them alongside the schemas.
export { MAX_AGE, MIN_AGE, feedCategoryValues, intentTagValues, reportReasonCategoryValues };

/** True when someone born on `birthDate` is at least `minAge` years old today. */
export function isOldEnough(birthDate: Date, minAge = MIN_AGE) {
  const now = new Date();
  const cutoff = new Date(now.getFullYear() - minAge, now.getMonth(), now.getDate());
  return birthDate <= cutoff;
}

/**
 * A birth date exactly as BirthDateSelect sends it ("YYYY-MM-DD"), as the UTC-midnight Date stored in User.birthDate.
 * Strict: a day that doesn't exist ("2001-02-30") is refused rather than rolled over into the next month, and a missing
 * field is refused rather than coerced (z.coerce.date() reads null as 1970-01-01).
 */
export function parseBirthDateInput(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date : null;
}

/** Not older than BirthDateSelect lets anyone pick: born in this year minus MAX_AGE or later. */
export function isPlausibleBirthDate(birthDate: Date, maxAge = MAX_AGE) {
  return birthDate.getUTCFullYear() >= new Date().getFullYear() - maxAge;
}

/**
 * A birth date from BirthDateSelect, with the joining age rules: at least MIN_AGE, no older than MAX_AGE. Used by
 * sign-up, onboarding and Settings' one-time "Add your date of birth". Issue messages: "invalid" or "underage".
 */
const birthDateField = z
  .unknown()
  .transform((value, ctx) => {
    const date = parseBirthDateInput(value);
    if (!date) {
      ctx.addIssue({ code: "custom", message: "invalid" });
      return z.NEVER;
    }
    return date;
  })
  .refine((date) => isPlausibleBirthDate(date), { message: "invalid" })
  .refine((date) => isOldEnough(date), { message: "underage" });

const baseProfileFields = {
  name: z.string().trim().min(2).max(60),
  bio: z.string().trim().max(500).optional().default(""),
  country: z.string().trim().min(2).max(60),
  languages: z.array(z.string().trim().min(2).max(30)).max(10),
  interests: z.array(z.string().trim().min(2).max(30)).max(15),
  openToIntents: z.array(z.enum(intentTagValues)).min(1),
};

// Used by settings updates for already-onboarded users — deliberately does
// NOT touch birthDate (collected once, at onboarding/signup, not editable
// here — same pattern most social apps use for a birthdate field).
export const profileUpdateSchema = z.object(baseProfileFields);

// Used by first-time onboarding — requires birthDate so every new profile
// gets age-gated, without retroactively forcing it on existing users. Also
// requires at least one language and one interest: isProfileComplete()
// (src/lib/page-guards.ts) already gates on interests.length > 0 to leave
// onboarding, but this schema previously allowed submitting with zero —
// completeOnboarding would then "succeed" and redirect to /home, which would
// immediately bounce back to /onboarding with no error shown, since nothing
// here actually enforced the requirement the redirect logic depended on.
// Every field is required except bio (see baseProfileFields.bio).
export const onboardingSchema = z.object({
  ...baseProfileFields,
  languages: baseProfileFields.languages.min(1),
  interests: baseProfileFields.interests.min(1),
  // Strict (birthDateField): a missing or impossible date is refused, never coerced into 1970-01-01 or the next month.
  birthDate: birthDateField,
});

export const usernameSchema = z
  .string()
  .trim()
  .min(3)
  .max(20)
  .regex(/^[a-zA-Z0-9_]+$/, "Letters, numbers, and underscores only.");

const passwordSchema = z.string().min(8).max(72);

const verificationMethodValues = ["EMAIL", "PHONE"] as const;

// Handles nobody should be able to register — they'd read as the app or its staff.
const RESERVED_USERNAMES = new Set([
  "admin", "administrator", "support", "moderator", "mod", "staff", "help", "root", "system", "official", "yukon3t", "yukon", "team",
]);

function isReservedUsername(username: string) {
  return RESERVED_USERNAMES.has(username.trim().toLowerCase());
}

export const signUpSchema = z
  .object({
    username: usernameSchema.refine((u) => !isReservedUsername(u), { message: "That username isn't available." }),
    email: z.string().trim().toLowerCase().email(),
    password: passwordSchema,
    // The same strict field as onboarding and Settings (birthDateField): a missing, partial or impossible date
    // ("2001-02-30") or one older than MAX_AGE is "invalid"; a future one or one under MIN_AGE is "underage".
    birthDate: birthDateField,
    verificationMethod: z.enum(verificationMethodValues),
    // Only used (and only required) when verifying by phone: the number the code is texted to.
    phone: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.verificationMethod === "PHONE" && !phoneSchema.safeParse(data.phone).success) {
      ctx.addIssue({ code: "custom", path: ["phone"], message: "Enter a valid phone number." });
    }
  });

export const loginSchema = z.object({
  identifier: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(72),
});

export const setPasswordSchema = z.object({
  password: passwordSchema,
  // Only required when the user already has a passwordHash (checked
  // imperatively in the setPassword action, not here, since that depends on
  // DB state the schema itself can't see) — prevents a hijacked session
  // cookie from being escalated into a durable password-login backdoor.
  currentPassword: z.string().max(72).optional(),
});

// E.164: "+" then 8-15 digits — assembled client-side from the country
// selector and national number (PhoneNumberField), re-validated here since
// this is what actually gets sent to Twilio. Shape only: the actions that
// text a code use validPhoneSchema (src/lib/phone-number.ts), which also
// checks the number is a real one. That check isn't here because this file is
// bundled client-side and would drag libphonenumber's metadata into every page.
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Enter a valid phone number.");

export const verifyPhoneCodeSchema = z.object({
  phone: phoneSchema,
  code: z.string().trim().regex(/^\d{4,10}$/, "Enter the code we sent you."),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(1),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    path: ["confirmPassword"],
    message: "Those passwords don't match.",
  });

// HIDDEN is admin-only — enforced server-side in updatePrivacy (src/app/actions/profile.ts),
// not just by hiding the option in the Settings UI for non-admins.
const postsVisibilityValues = ["PUBLIC", "CONNECTIONS_ONLY", "HIDDEN"] as const;

export const privacySchema = z.object({
  postsVisibility: z.enum(postsVisibilityValues),
  discoverable: z.boolean(),
  // "Allow others to repost my Stories" (actions/story-reshare.ts); an unticked box is the opt-out.
  allowStoryReposts: z.boolean(),
  // "Allow others to download my Muses" (actions/muse-download.ts); an unticked box is the opt-out.
  allowMuseDownloads: z.boolean(),
});

const ringtoneValues = ["CLASSIC", "CHIME", "DIGITAL", "MARIMBA", "PULSE"] as const;

export const ringtoneSchema = z.object({
  ringtone: z.enum(ringtoneValues),
});

// Settings -> Notifications: "New members" (src/lib/new-member-alerts.ts), "Public holidays" (src/lib/holidays.ts) and
// "Game notifications" (Four in a Row invites and turns, src/lib/games/matches-data.ts).
export const notificationAlertsSchema = z.object({
  newMemberAlerts: z.boolean(),
  holidayReminders: z.boolean(),
  gameNotifications: z.boolean(),
});

// Settings -> Privacy -> Birthday, "Add your birth date" (setBirthDateOnce): only for an account with none on it, once.
// The same age rules as onboarding (birthDateField), plus the "this can't be changed later" box, which must be ticked.
export const birthDateOnceSchema = z.object({
  birthDate: birthDateField,
  confirm: z.literal("on"),
});

// Settings -> Privacy, "Share my birthday" (updateBirthdaySharing): who is reminded, or NONE (Off, an explicit choice).
export const birthdaySharingSchema = z.object({
  audience: z.enum(BIRTHDAY_AUDIENCE_VALUES),
});

// The quick-wish sheet (sendBirthdayWish): one reaction, one ready-made message (worded on the server, in the sender's
// language) or the sender's own text.
const birthdayCelebrantId = z.string().cuid();
export const birthdayWishSchema = z.discriminatedUnion("kind", [
  z.object({ celebrantId: birthdayCelebrantId, kind: z.literal("emoji"), emoji: z.enum(BIRTHDAY_EMOJIS) }),
  z.object({ celebrantId: birthdayCelebrantId, kind: z.literal("preset"), presetId: z.enum(BIRTHDAY_PRESET_IDS) }),
  z.object({
    celebrantId: birthdayCelebrantId,
    kind: z.literal("custom"),
    text: z.string().trim().min(1).max(BIRTHDAY_WISH_TEXT_MAX),
  }),
]);

// Digital gifts (app/actions/gifts.ts, rules in src/lib/gifts.ts). The note's own length (GIFT_MESSAGE_MAX, counted
// after trimming) is checked by giftMessageRefusal; this only bounds what is accepted at all.
const giftSku = z.string().regex(/^[a-z0-9][a-z0-9.-]{0,63}$/);
export const giftIntentSchema = z.object({
  productSku: giftSku,
  recipientId: z.string().cuid(),
  message: z.string().max(1000).nullable().optional(),
  place: z
    .union([
      z.object({ context: z.literal("DIRECT") }),
      z.object({ context: z.literal("CHAT"), conversationId: z.string().cuid() }),
      z.object({ context: z.literal("LIVE"), liveStreamId: z.string().cuid() }),
    ])
    .optional(),
});
export const giftSendIdSchema = z.string().cuid();
export const giftItemSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const giftEquipKindSchema = z.enum(["FRAME", "BADGE"]);
export const giftsFromSchema = z.object({ giftsFrom: z.enum(["EVERYONE", "CONNECTIONS", "NOBODY"]) });
// Phase A (occasion-aware gifting).
export const giftCatalogSchema = z.object({
  recipientId: z.string().cuid(),
  context: z.enum(["DIRECT", "CHAT", "LIVE"]).optional(),
});
export const giftFreeSchema = z.object({
  productSku: giftSku,
  recipientId: z.string().cuid(),
  message: z.string().max(1000).nullable().optional(),
  place: z
    .union([
      z.object({ context: z.literal("DIRECT") }),
      z.object({ context: z.literal("CHAT"), conversationId: z.string().cuid() }),
    ])
    .optional(),
});
export const giftOwnedIdSchema = z.string().cuid();
// Gift marketplace (app/actions/gift-market.ts). A favorite's sku, and a recipient search (within the user's own
// recent recipients and connections; up to 60 characters).
export const giftMarketSkuSchema = giftSku;
export const giftMarketQuerySchema = z.string().max(60);
// Admin coin grants (app/actions/coins.ts): the recipient by username or id, a whole amount, a reason, and the form's
// one-time id (a double submit grants once). Bounds match src/lib/coins.ts (COIN_GRANT_MAX, COIN_GRANT_REASON_MAX).
export const coinGrantSchema = z.object({
  recipient: z.string().trim().min(1).max(64),
  amount: z.coerce.number().int().min(1).max(100_000),
  reason: z.string().trim().min(3).max(200),
  formId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
});
export const giftSelfOccasionKindSchema = z.enum(["GRADUATION", "NEW_JOB", "ACHIEVEMENT", "MILESTONE"]);
export const giftOccasionSettingsSchema = z.object({
  anniversaryOptIn: z.boolean(),
  cultureOccasions: z.boolean(),
});

// Challenges (Gift Universe Phase B, app/actions/challenges.ts; rules in src/lib/challenges.ts). The exact length rules
// (CHALLENGE_TITLE_MAX / CHALLENGE_DESCRIPTION_MAX, after trimming) are challengeTextRefusal's; these only bound input.
export const challengeIdSchema = z.string().cuid();
export const challengeCreateSchema = z.object({
  place: z.union([
    z.object({ context: z.literal("CIRCLE"), circleId: z.string().cuid() }),
    z.object({ context: z.literal("LIVE"), liveStreamId: z.string().cuid() }),
  ]),
  title: z.string().max(400),
  description: z.string().max(2000).nullable().optional(),
});
export const challengeWinnersSchema = z.object({
  challengeId: z.string().cuid(),
  winnerIds: z.array(z.string().cuid()).min(1).max(10),
});

// Cipher Quest (app/actions/circle-quest.ts; rules in src/lib/circle-quest.ts). `level` is the level the form was
// showing, so an answer typed for a level someone else has just solved is never checked against the next one.
export const circleQuestStartSchema = z.object({ circleId: z.string().cuid() });
export const circleQuestAnswerSchema = z.object({
  circleId: z.string().cuid(),
  level: z.number().int().min(1).max(50),
  answer: z.string().trim().min(1).max(CIRCLE_QUEST_ANSWER_MAX),
});

// Lost in Translation (app/actions/lost-in-translation.ts; rules in src/lib/lost-in-translation.ts). `round` is the
// round the form was showing, so an answer typed for a round the partner has just solved is never checked against the
// next one.
export const litStartSchema = z.object({ conversationId: z.string().cuid() });
export const litGameIdSchema = z.string().cuid();
export const litAnswerSchema = z.object({
  gameId: z.string().cuid(),
  round: z.number().int().min(1).max(LIT_ROUNDS),
  answer: z.string().trim().min(1).max(LIT_ANSWER_MAX),
});

// Games hub (app/actions/games.ts; rules in src/lib/games/progress.ts). A puzzle is named by its id only ("b01"); a
// submitted Sudoku is the whole board as 81 digits 1-9 (only a full board is ever checked against the solution).
export const gameDifficultySchema = z.enum(GAME_DIFFICULTIES);
export const gamePuzzleIdSchema = z.string().regex(PUZZLE_ID_PATTERN);
export const sudokuPuzzleRequestSchema = z.object({
  difficulty: gameDifficultySchema,
  afterId: gamePuzzleIdSchema.nullish(),
});
export const sudokuSubmitSchema = z.object({
  puzzleId: gamePuzzleIdSchema,
  grid: z.string().regex(/^[1-9]{81}$/),
});
// Memory Pairs and Merge (Phase 2) are dealt from numbered seeds (src/lib/games/deals.ts), named like Sudoku's puzzles.
// A finished Memory Pairs game is the list of cards flipped (card numbers 0-47, at most MEMORY_MAX_FLIPS); a Merge
// claim is the list of moves as letters L R U D (at most MERGE_MAX_MOVES). Both are replayed on the server.
export const gameDealRequestSchema = z.object({
  difficulty: gameDifficultySchema,
  afterId: gamePuzzleIdSchema.nullish(),
});
/** A deal's ticket (src/lib/games/deal-ticket.ts): opaque here, checked by the action. */
const gameDealTicketSchema = z.string().min(1).max(DEAL_TICKET_MAX_LENGTH);
export const memorySubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  flips: z.array(z.number().int().min(0).max(MEMORY_LEVELS.expert.pairs * 2 - 1)).min(2).max(MEMORY_MAX_FLIPS),
  ticket: gameDealTicketSchema,
});
export const mergeSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  moves: z.string().min(1).max(MERGE_MAX_MOVES).regex(/^[LRUD]+$/),
  ticket: gameDealTicketSchema,
});
// Four in a Row (Phase 3). Solo: the player's own columns only (one digit 0-6 each, at least 4 for a line, at most
// FOUR_SOLO_MAX_PLAYER_MOVES); the computer's answers are replayed from the deal's seed on the server.
export const fourSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  moves: z.string().min(4).max(FOUR_SOLO_MAX_PLAYER_MOVES).regex(/^[0-6]+$/),
  ticket: gameDealTicketSchema,
});
// Chess (Phase 4). Solo: the player's own moves only, UCI ("e2e4", "e7e8q") separated by single spaces, at most
// CHESS_SOLO_MAX_PLAYER_MOVES; the computer's answers are replayed from the deal's seed on the server.
export const chessSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  moves: z
    .string()
    .min(4)
    .max(CHESS_SOLO_MAX_PLAYER_MOVES * 6)
    .regex(/^[a-h][1-8][a-h][1-8][nbrq]?( [a-h][1-8][a-h][1-8][nbrq]?)*$/)
    .refine((moves) => moves.split(" ").length <= CHESS_SOLO_MAX_PLAYER_MOVES),
  ticket: gameDealTicketSchema,
});
// Pool and Snooker (Phase 5). Solo: the player's own shots only, as tokens separated by single spaces (src/lib/games/cue/
// shot.ts: angle, power, spin and cue-ball placement as integers), at most CUE_SOLO_MAX_PLAYER_SHOTS per game; the
// computer's shots are replayed from the deal's seed on the server.
const cueShotListSchema = (max: number) =>
  z
    .string()
    .min(1)
    .max(max * (SHOT_TOKEN_MAX_LENGTH + 1))
    .regex(SHOT_LIST_PATTERN)
    .refine((shots) => shots.split(" ").length <= max);
export const poolSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  shots: cueShotListSchema(CUE_SOLO_MAX_PLAYER_SHOTS.pool),
  ticket: gameDealTicketSchema,
});
export const snookerSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  shots: cueShotListSchema(CUE_SOLO_MAX_PLAYER_SHOTS.snooker),
  ticket: gameDealTicketSchema,
});
// Word Tiles (Phase 6). Solo: the player's own turns only, as move tokens separated by single spaces (src/lib/games/
// word-tiles/rules.ts: "P" placements, "X" swaps, "-" passes), at most WT_SOLO_MAX_PLAYER_TURNS; the bag and the
// computer's turns are replayed from the deal's seed on the server, every word checked against the dictionary.
export const wordTilesSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  moves: z
    .string()
    .min(1)
    .max(WT_SOLO_MAX_PLAYER_TURNS * (WT_TOKEN_MAX_LENGTH + 1))
    .refine((moves) => {
      const tokens = moves.split(" ");
      return tokens.length <= WT_SOLO_MAX_PLAYER_TURNS && tokens.every((t) => WT_MOVE_TOKEN.test(t));
    }),
  ticket: gameDealTicketSchema,
});
// Penalty Shootout (Phase 7). Solo: the player's own choice on every kick, as tokens separated by single spaces
// (src/lib/games/soccer/shootout.ts: "K" + aim column, row, power, curl letter when kicking; "D" + zone column, row when
// in goal), at most SOCCER_SOLO_MAX_PLAYER_CHOICES; every computer choice is replayed from the deal's seed on the
// server. Two players on one device never send anything.
export const soccerSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  choices: z
    .string()
    .min(3)
    .max(SOCCER_SOLO_MAX_PLAYER_CHOICES * 6)
    .refine((choices) => {
      const tokens = choices.split(" ");
      return tokens.length <= SOCCER_SOLO_MAX_PLAYER_CHOICES && tokens.every((t) => CHOICE_TOKEN.test(t));
    }),
  ticket: gameDealTicketSchema,
});
// Ghost Racing (Phase 8). A run is its canonical run-length-encoded input stream (src/lib/games/racing/inputs.ts: one
// letter per tick's steer + pedal, a count after it when 2 or more), at most RACING_MAX_STREAM_CHARS characters (the
// decoder also caps the ticks at RACING_MAX_TICKS). Solo: the stream and the deal's ticket; the server replays it and the
// deal's computer ghost. Shared runs (actions/game-ghosts.ts): a space and a track by id, the stream, and the ticket it was
// driven under: a solo deal's id ("b07", whose level's track must be `track`) or "track:<key>" (a race against a shared run).
const racingInputsSchema = z.string().min(1).max(RACING_MAX_STREAM_CHARS).regex(STREAM_PATTERN);
export const racingSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  inputs: racingInputsSchema,
  ticket: gameDealTicketSchema,
});
// Tic-Tac-Toe (Phase 9). Solo: the player's own squares only (one letter a-y each, at least 3 for a line, at most
// TTT_SOLO_MAX_PLAYER_MOVES); the computer's answers are replayed from the deal's seed on the server, which also checks
// every square is on that level's board.
export const ticTacToeSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  moves: z.string().min(3).max(TTT_SOLO_MAX_PLAYER_MOVES).regex(/^[a-y]+$/),
  ticket: gameDealTicketSchema,
});
// Jigsaw (Phase 9). Every placement tried (two characters each: the piece, then the space), at least the 9 of a
// Beginner picture, at most JIGSAW_MAX_PLACEMENTS; the server replays them from the deal's seed.
export const jigsawSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  placements: z
    .string()
    .min(18)
    .max(JIGSAW_MAX_PLACEMENTS * 2)
    .regex(/^(?:[0-9a-zA-Z]{2})+$/),
  ticket: gameDealTicketSchema,
});
// Blackjack (Phase 10). A round is its decisions, one letter each (h Hit, s Stand, d Double), at most BJ_MAX_DECISIONS; the
// server deals the same cards from the deal's seed and checks every decision is legal where it comes. (A round can in
// principle be taken without a single decision, by naturals alone, so the list may be empty.)
export const blackjackSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  decisions: z.string().max(BJ_MAX_DECISIONS).regex(BJ_DECISIONS_PATTERN),
  ticket: gameDealTicketSchema,
});
// Bowling (Phase 10). The person's aimed throws as space-separated tokens (bowling/roll.ts), at most
// BOWLING_SOLO_MAX_ROLLS; strict token parsing and the replay (which decides whether the game is finished) happen in the
// action.
export const bowlingSubmitSchema = z.object({
  dealId: gamePuzzleIdSchema,
  rolls: z
    .string()
    .min(1)
    .max(BOWLING_SOLO_MAX_ROLLS * (ROLL_TOKEN_MAX_LENGTH + 1))
    .regex(/^[0-9xaph -]+$/),
  ticket: gameDealTicketSchema,
});
const ghostSpaceSchema = z.object({ kind: z.enum(["CIRCLE", "COLLAB"]), id: z.string().cuid() });
// Where a shared run is listed or shared: a Circle or Collab as above, or the person's connections (CONNECTION, no id:
// strict, so a CONNECTION with an id is refused). Only listing and sharing take it.
const ghostVenueSchema = z.union([ghostSpaceSchema, z.strictObject({ kind: z.literal("CONNECTION") })]);
export const ghostListSchema = z.object({ space: ghostVenueSchema, track: z.enum(TRACK_KEYS).optional() });
export const ghostRefSchema = z.object({ ghostId: z.string().cuid() });
export const ghostShareSchema = z.object({
  space: ghostVenueSchema,
  track: z.enum(TRACK_KEYS),
  inputs: racingInputsSchema,
  dealId: z.union([gamePuzzleIdSchema, z.string().regex(/^track:[a-z]{1,20}$/)]),
  ticket: gameDealTicketSchema,
});
// Shared matches (actions/game-matches.ts): ids only; the server derives every player and space itself.
export const gameMatchIdSchema = z.string().cuid();
const gameMatchSpaceSchema = z.object({ kind: z.enum(["CIRCLE", "COLLAB"]), id: z.string().cuid() });
// Where a two-player match is played (Phase C): a Circle or Collab as above, or between two accepted connections
// (CONNECTION, no id: strict, so a CONNECTION with an id is refused). Only the two-player picker and invite take it;
// group games keep gameMatchSpaceSchema, Circle or Collab only (ghost runs have their own venue schema above).
const gameMatchVenueSchema = z.union([gameMatchSpaceSchema, z.strictObject({ kind: z.literal("CONNECTION") })]);
export const gameMatchOpponentsSchema = z.object({
  space: gameMatchVenueSchema,
  query: z.string().trim().max(60).optional(),
});
// `bestOf` (Games hub Phase D): 1 = a single game (also when left out, as older tabs send it), 3 = a best of three.
// `level` (Phase E): Tic-Tac-Toe only, the board the match is played on (beginner 3 x 3, intermediate 4 x 4, expert
// 5 x 5); refused for every other game. Left out = no level = the Expert 5 x 5 board, as before.
// `format` (Bowling online: Quick game): Bowling only, "full" (the ten-frame game, also when left out, as older tabs send
// it) or "quick" (three throws each, always a single game: a quick invite with bestOf 3 is refused); refused for every
// other game.
export const gameMatchInviteSchema = z
  .object({
    game: z.enum(MATCH_GAMES),
    space: gameMatchVenueSchema,
    inviteeId: z.string().cuid(),
    bestOf: z.union([z.literal(1), z.literal(3)]).default(1),
    level: z.enum(GAME_DIFFICULTIES).optional(),
    format: z.enum(BOWLING_MATCH_FORMATS).optional(),
  })
  .refine((v) => v.level === undefined || v.game === "ticTacToe")
  .refine((v) => v.format === undefined || v.game === "bowling")
  .refine((v) => v.format !== "quick" || v.bestOf === 1);
export const gameMatchRespondSchema = z.object({ matchId: gameMatchIdSchema, accept: z.boolean() });
// A move is a column (Four in a Row), or a UCI move (Chess), one shot token (Pool, Snooker), one Word Tiles token, one
// Tic-Tac-Toe square (a letter a-y) or one aimed Bowling throw (bowling/roll.ts, Bowling online) as
// `move`: exactly one of the two fields; the action checks it fits the match's game. `level` (Phase E): the level the
// Tic-Tac-Toe screen shows, sent with every move; a Beginner or Intermediate match (3 x 3, 4 x 4) refuses a move
// without the same one as "stale" (matches.ts moveLevelStale); Expert and no-level matches take it either way.
export const gameMatchMoveSchema = z
  .object({
    matchId: gameMatchIdSchema,
    level: z.enum(GAME_DIFFICULTIES).optional(),
    column: z.number().int().min(0).max(6).optional(),
    move: z
      .string()
      .max(Math.max(SHOT_TOKEN_MAX_LENGTH, WT_TOKEN_MAX_LENGTH, ROLL_TOKEN_MAX_LENGTH))
      .refine(
        (move) =>
          UCI_MOVE_PATTERN.test(move) ||
          SHOT_TOKEN_PATTERN.test(move) ||
          WT_MOVE_TOKEN.test(move) ||
          TTT_MOVE_PATTERN.test(move) ||
          ROLL_TOKEN_PATTERN.test(move),
      )
      .optional(),
    expectedMoveCount: z.number().int().min(0).max(MATCH_MAX_MOVES),
  })
  .refine((v) => (v.column === undefined) !== (v.move === undefined));
export const gameMatchListSchema = z.object({ game: z.enum(MATCH_GAMES).optional() });
export const gameMatchRefSchema = z.object({ matchId: gameMatchIdSchema });
// Word Tiles group games (actions/game-group-matches.ts): 2 or 3 different people invited (the host is added by the
// server), and one turn token from the board (never a leave token: leaving is its own action).
// A group game has no level (Phase E levels are Tic-Tac-Toe's, two players only): one sent is refused.
export const wordTilesGroupCreateSchema = z.object({
  space: gameMatchSpaceSchema,
  level: z.never().optional(),
  inviteeIds: z
    .array(z.string().cuid())
    .min(GROUP_MIN_INVITEES)
    .max(GROUP_MAX_INVITEES)
    .refine((ids) => new Set(ids).size === ids.length, { message: "duplicate" }),
});
export const wordTilesGroupMoveSchema = z.object({
  matchId: gameMatchIdSchema,
  move: z.string().max(WT_TOKEN_MAX_LENGTH).regex(WT_MOVE_TOKEN),
  expectedMoveCount: z.number().int().min(0).max(GROUP_MAX_MOVES),
});

export const autoTranslateSchema = z.object({
  autoTranslate: z.boolean(),
});

// translateContent (actions/translation.ts): which posts/comments/messages to translate, by id only; the server loads
// the text itself after checking the viewer may read it.
export const translateRequestSchema = z.object({
  items: z
    .array(
      z.object({
        kind: z.enum(TRANSLATION_KINDS),
        id: z
          .string()
          .min(1)
          .max(64)
          .regex(/^[A-Za-z0-9_-]+$/),
      }),
    )
    .min(1)
    .max(TRANSLATION_BATCH_MAX),
});

// Live translated captions in 1:1 calls (actions/call-captions.ts).
const captionId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
// Declining a ringing 1:1 call with a quick reply (declineCallWithReply in actions/calls.ts). A preset by id only; custom
// text is cleaned up and capped by callQuickReplyContent (src/lib/call-quick-reply.ts), this only bounds the raw input.
export const callQuickReplySchema = z.object({
  callId: captionId,
  reply: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("preset"), presetId: z.enum(CALL_QUICK_REPLY_PRESET_IDS) }),
    z.object({ kind: z.literal("custom"), text: z.string().min(1).max(CALL_QUICK_REPLY_CUSTOM_RAW_MAX) }),
  ]),
});
export const callCaptionCallSchema = z.object({ callId: captionId });
export const callCaptionConsentSchema = z.object({ callId: captionId, on: z.boolean() });
export const callCaptionStartSchema = z.object({
  callId: captionId,
  sdp: z.string().min(1).max(CALL_CAPTION_MAX_SDP_CHARS).startsWith("v=0"),
});
export const callCaptionSessionSchema = z.object({ sessionId: captionId });
// The raw sentence may be a little longer than what is shown (spaces are collapsed before the cap).
export const callCaptionTranslateSchema = z.object({
  callId: captionId,
  text: z.string().min(1).max(CALL_CAPTION_MAX_CHARS * 2),
});

export const circleSchema = z.object({
  name: z.string().trim().min(3).max(60),
  description: z.string().trim().min(10).max(1000),
  category: z.array(z.string().trim().min(2).max(40)).min(1).max(5),
  visibility: z.enum(["PUBLIC", "PRIVATE"]).optional().default("PUBLIC"),
});

export const updateCircleDetailsSchema = z.object({
  name: z.string().trim().min(3).max(60),
  // "Theme" in the UI (the creation wizard's third step) — same bounds as at
  // creation (circleSchema above).
  description: z.string().trim().min(10).max(1000),
  category: z.array(z.string().trim().min(2).max(40)).min(1).max(5),
  // Omitted = leave the Circle's privacy as it is.
  visibility: z.enum(["PUBLIC", "PRIVATE"]).optional(),
});

// inviteToCircle. Past CIRCLE_INVITE_MAX distinct people the action answers
// too_many (selectCircleInvitees); this bound only keeps the input small.
export const circleInviteSchema = z.object({
  inviteeIds: z.array(z.string().cuid()).min(1).max(CIRCLE_INVITE_MAX * 2),
});

export const announcementSchema = z.object({
  title: z.string().trim().min(ANNOUNCEMENT_TITLE_MIN).max(ANNOUNCEMENT_TITLE_MAX),
  body: z.string().trim().min(ANNOUNCEMENT_BODY_MIN).max(ANNOUNCEMENT_BODY_MAX),
  // All three optional — most announcements are text-only. mediaUrl is
  // required alongside mediaType and mediaThumbnailUrl is VIDEO-only, both
  // enforced imperatively in createAnnouncement (same pattern storySchema
  // uses for its own mediaUrl/mediaThumbnailUrl).
  mediaType: z.enum(["IMAGE", "VIDEO"]).optional(),
  mediaUrl: z.string().url().optional(),
  mediaThumbnailUrl: z.string().url().optional(),
});

// One language's own version of an announcement (src/lib/announcement-translations.ts): a supported language other
// than the base English, both halves required (a language never has a title without a body or vice versa), and the
// same bounds as the base title/body. Text still holding a partial draft's "not translated yet" marker is refused, so
// an unfinished machine draft can't be posted or saved.
const notUntranslated = (text: string) => !hasUntranslatedMarker(text);
export const announcementTranslationSchema = z.object({
  locale: z.string().refine(isAnnouncementTranslationLocale, { message: "unsupported_locale" }),
  title: z
    .string()
    .trim()
    .min(ANNOUNCEMENT_TITLE_MIN)
    .max(ANNOUNCEMENT_TITLE_MAX)
    .refine(notUntranslated, { message: "untranslated" }),
  body: z
    .string()
    .trim()
    .min(ANNOUNCEMENT_BODY_MIN)
    .max(ANNOUNCEMENT_BODY_MAX)
    .refine(notUntranslated, { message: "untranslated" }),
});

// Every translation posted with one announcement: at most one per language.
export const announcementTranslationsSchema = z
  .array(announcementTranslationSchema)
  .max(ANNOUNCEMENT_TRANSLATION_LOCALES.length)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      if (seen.has(row.locale)) ctx.addIssue({ code: "custom", message: "duplicate_locale", path: [index, "locale"] });
      seen.add(row.locale);
    });
  });

// "Draft translations" (actions/announcement-drafts.ts), one language per call: the English text as typed so far,
// the language, and the halves it still needs (draftTargets). The English must already be postable, so a draft is
// never made of a fragment.
export const announcementDraftSchema = z.object({
  title: z.string().trim().min(ANNOUNCEMENT_TITLE_MIN).max(ANNOUNCEMENT_TITLE_MAX),
  body: z.string().trim().min(ANNOUNCEMENT_BODY_MIN).max(ANNOUNCEMENT_BODY_MAX),
  locale: z.string().refine(isAnnouncementTranslationLocale, { message: "unsupported_locale" }),
  fields: z.array(z.enum(["title", "body"])).min(1).max(2),
});

// updateAnnouncement: which posted announcement, and what happens to its attachment ("keep" leaves it, "remove"
// clears it, "replace" takes the newly uploaded mediaType/mediaUrl(/mediaThumbnailUrl) from announcementSchema).
export const announcementEditSchema = z.object({
  id: z.string().cuid(),
  media: z.enum(["keep", "remove", "replace"]),
});

export const channelSchema = z.object({
  name: z.string().trim().min(2).max(50),
  type: z.enum(["TEXT", "VOICE"]),
  topic: z.string().trim().max(200).optional().default(""),
  visibility: z.enum(["PUBLIC", "PRIVATE"]).optional().default("PUBLIC"),
});

export const updateChannelSchema = z.object({
  name: z.string().trim().min(2).max(50),
  topic: z.string().trim().max(200).optional().default(""),
  visibility: z.enum(["PUBLIC", "PRIVATE"]),
});

// A colored-background text post's or video frame's preset (src/lib/post-backgrounds.ts): only a catalogue key, never a
// color or CSS.
export const postBackgroundKeySchema = z.enum(POST_BACKGROUND_KEYS);

// A post's optional music (src/lib/post-music.ts): only a built-in track key, never a URL or file.
export const postMusicKeySchema = z.enum(POST_MUSIC_KEYS);

export const postSchema = z
  .object({
    circleId: z.string().cuid().optional(),
    // Not z.string().cuid(): pre-existing Circles' General/Voice channels
    // were backfilled (migration 20260807020052) with gen_random_uuid()
    // ids, not Prisma's cuid() — a strict cuid check here rejects every
    // post to any Circle created before that migration.
    channelId: z.string().min(1).optional(),
    // No practical cap on post length — raised from 2000 so "show more"
    // can expand posts of any size. Still bounded (not fully unlimited) so a
    // single request can't ship an arbitrarily huge payload. A colored-background text post has its own, lower cap
    // (STYLED_POST_MAX_CHARS, checked by styledPostRefusal). Line breaks are normalised to LF first: a textarea
    // submits CRLF, which would count each break twice against this cap and the styled one.
    content: z
      .string()
      .transform((value) => value.replace(/\r\n?/g, "\n"))
      .pipe(z.string().trim().max(50000))
      .optional()
      .default(""),
    intentTag: z.enum(intentTagValues).optional(),
    // Everyone/Friends only/Private (post-composer.tsx) — createPost forces
    // this to PUBLIC when circleId is set, since Circle membership is
    // already that post's access boundary (see getVisiblePostsWhere).
    visibility: z.enum(["PUBLIC", "CONNECTIONS_ONLY", "PRIVATE"]).optional().default("PUBLIC"),
    feedCategory: z.enum(feedCategoryValues).optional().default("GENERAL"),
    mediaType: z.enum(["NONE", "IMAGE", "VIDEO", "EMBED", "LINK", "GIF"]).optional().default("NONE"),
    mediaUrls: z.array(z.string().url()).max(10).optional().default([]),
    videoUrl: z.string().url().optional(),
    videoThumbnailUrl: z.string().url().optional(),
    // Client-probed video duration — not a security boundary (nothing stops
    // a client from lying); it is stored and shown with the video, nothing
    // more.
    // Rounded rather than required to already be a whole number — the web
    // upload path's own <video>.duration probe always sends a rounded
    // value, but the native Android picker's durationMs/1000.0 didn't, and
    // a strict .int() here rejected that fractional value outright, which
    // failed the *entire* post with an unrelated-looking generic "invalid"
    // error (confirmed live: 10.006 seconds killed a whole video post).
    // Rounding server-side closes this off regardless of what any future
    // client-side duration source happens to send.
    videoDurationSeconds: z.coerce.number().positive().transform(Math.round).optional(),
    // Raw pasted link — for mediaType EMBED, server-side input to
    // parseVideoEmbedUrl() (only the parsed provider+id is stored). For
    // mediaType LINK (any other http(s) URL), input to normalizeLinkUrl()
    // and stored as-is, since it's only ever rendered as a plain <a href>.
    embedUrl: z.string().trim().max(2000).optional(),
    eventAt: z.coerce.date().optional(),
    eventLocation: z.string().trim().min(2).max(200).optional(),
    // Text-only posts up to STYLED_POST_MAX_CHARS, or the author's own video: createPost checks with styledPostRefusal.
    backgroundStyle: postBackgroundKeySchema.optional(),
    // Video, photo(s) or text posts only: createPost checks with postMusicRefusal.
    musicTrack: postMusicKeySchema.optional(),
  })
  // A post needs a caption, media, or event details — never all three empty.
  .refine((data) => data.content.length > 0 || data.mediaType !== "NONE" || Boolean(data.eventAt), {
    message: "A post needs a caption or media.",
    path: ["content"],
  })
  .refine((data) => !data.eventAt || data.eventAt > new Date(), {
    message: "Event date must be in the future.",
    path: ["eventAt"],
  })
  .refine((data) => !data.eventAt || Boolean(data.eventLocation), {
    message: "Events need a location.",
    path: ["eventLocation"],
  });

// Public-bucket kinds a browser may ask a presigned upload for. Never a profile picture: those go only to the private
// avatar bucket (requestPrivateAvatarUpload).
const uploadKindValues = [
  "post-image",
  "post-video",
  "video-thumb",
  "message-audio",
  "message-video",
  "message-image",
  "circle-cover",
  "story-image",
  "story-video",
  "ad-image",
  "ad-video",
  "collab-material",
  "voice-dictation",
  "comment-audio",
  "comment-video",
  "muse-video",
  "muse-audio",
] as const;

// Private chat-bucket kinds (Phase 2): accepted by the presign and multipart routes, never by the native video upload.
const chatUploadKindValues = ["chat-image", "chat-video", "chat-audio", "chat-thumb"] as const;
const anyUploadKindValues = [...uploadKindValues, ...chatUploadKindValues] as const;

export const requestUploadSchema = z.object({
  kind: z.enum(anyUploadKindValues),
  contentType: z.string().trim().min(1).max(100),
});

export const requestUploadBatchSchema = z
  .array(requestUploadSchema)
  .min(1)
  .max(12);

export const startMultipartSchema = z.object({
  kind: z.enum(anyUploadKindValues),
  contentType: z.string().trim().min(1).max(100),
  size: z.coerce.number().int().positive(),
});

/** Like startMultipartSchema, but the size is the device's report and may be 0 (unknown): see createSinglePartUpload. */
export const startNativeVideoUploadSchema = startMultipartSchema.extend({
  kind: z.enum(uploadKindValues),
  size: z.coerce.number().int().min(0),
});

export const multipartRefSchema = z.object({
  key: z.string().trim().min(1).max(500),
  uploadId: z.string().trim().min(1).max(1000),
});

export const completeMultipartSchema = multipartRefSchema.extend({
  partCount: z.coerce.number().int().positive().max(10_000),
});

// Profile pictures (private avatar bucket): one content type for both sizes (the client encodes them the same way),
// then the two upload keys it was given. Ownership/shape of the keys is checked again with isPrivateKeyOwnedBy.
export const requestPrivateAvatarUploadSchema = z.object({
  contentType: z.string().trim().min(1).max(100),
});

export const confirmPrivateAvatarUploadSchema = z.object({
  thumbKey: z.string().trim().min(1).max(200),
  fullKey: z.string().trim().min(1).max(200),
});

// No publicUrl: the stored URL is derived from the key on the server (confirmCircleCoverUpload).
export const confirmCircleCoverUploadSchema = z.object({
  circleId: z.string().cuid(),
  key: z.string().trim().min(1).max(500),
});

export const imageFromUrlSchema = z.object({
  url: z.string().trim().url().max(2000),
});

export const collabPostSchema = z
  .object({
    title: z.string().trim().min(5).max(100),
    description: z.string().trim().min(20).max(2000),
    type: z.string().trim().min(2).max(60),
    worldwide: z.coerce.boolean().optional().default(false),
    countries: z.array(z.string().trim().min(2).max(60)).max(20).optional().default([]),
    visibility: z.enum(["PUBLIC", "PRIVATE"]).optional().default("PUBLIC"),
    // Only meaningful (and required) when visibility is PRIVATE — who the
    // organizer is inviting up front. See createCollabPost.
    inviteeIds: z.array(z.string().cuid()).max(50).optional().default([]),
    // Circles (that the organizer created) whose members are invited too —
    // see selectCircleInvitees in lib/collab-circle-invite.ts.
    circleIds: z.array(z.string().cuid()).max(COLLAB_CIRCLE_IDS_MAX).optional().default([]),
    // Optional recurring session schedule — see CollabBoardPost.scheduleDays's
    // own doc comment on why both are entered directly in UTC. Either both
    // are set (a schedule) or neither is (no schedule) — enforced below.
    scheduleDays: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional().default([]),
    scheduleTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour HH:mm time")
      .optional(),
  })
  // Worldwide posts skip the country list entirely; anything else still
  // needs at least one — the 10-country cap this replaced was read as "this
  // app only supports 10 countries," when really it was just an unlabeled
  // selection limit with no "open to everyone" escape hatch.
  .refine((data) => data.worldwide || data.countries.length > 0, {
    message: "Pick at least one country, or mark this worldwide.",
    path: ["countries"],
  })
  .refine((data) => data.visibility !== "PRIVATE" || data.inviteeIds.length > 0 || data.circleIds.length > 0, {
    message: "Invite at least one person or Circle, or make this collaboration public.",
    path: ["inviteeIds"],
  })
  .refine((data) => data.scheduleDays.length === 0 || !!data.scheduleTime, {
    message: "Pick a time for the recurring session.",
    path: ["scheduleTime"],
  })
  .refine((data) => !data.scheduleTime || data.scheduleDays.length > 0, {
    message: "Pick at least one day for the recurring session.",
    path: ["scheduleDays"],
  });

export const collabInviteSchema = z
  .object({
    inviteeIds: z.array(z.string().cuid()).max(50),
    circleIds: z.array(z.string().cuid()).max(COLLAB_CIRCLE_IDS_MAX),
  })
  .refine((data) => data.inviteeIds.length > 0 || data.circleIds.length > 0, {
    message: "Pick at least one person or Circle to invite.",
    path: ["inviteeIds"],
  });

// requestAdUpload (public /advertise): the creative's declared type and size, plus the poster frame for a video. The
// declared size is checked against the kind's cap before any URL is minted; the real size is HEAD-checked again by
// createAdCampaign.
export const adUploadRequestSchema = z.object({
  mediaType: z.enum(["IMAGE", "VIDEO"]),
  contentType: z.string().trim().min(1).max(100),
  size: z.coerce.number().int().positive(),
  thumbContentType: z.string().trim().min(1).max(100).optional(),
  thumbSize: z.coerce.number().int().positive().optional(),
});

export const adBookingSchema = z.object({
  companyName: z.string().trim().min(2).max(100),
  contactName: z.string().trim().min(2).max(100),
  contactEmail: z.string().trim().toLowerCase().email(),
  headline: z.string().trim().min(5).max(80),
  body: z.string().trim().min(10).max(280),
  // z.string().url() alone accepts any syntactically valid URL, including
  // javascript:/data: schemes — this is rendered as a raw <a href> to every
  // visitor (once approved) and to admins reviewing it beforehand, so
  // without this an advertiser could submit a script-executing "link" as a
  // stored XSS payload. http(s)-only closes that off.
  linkUrl: z
    .string()
    .trim()
    .url()
    .max(500)
    .refine((url) => /^https?:\/\//i.test(url), { message: "Link must start with http:// or https://" }),
  mediaType: z.enum(["IMAGE", "VIDEO"]),
  mediaUrl: z.string().url(),
  mediaThumbnailUrl: z.string().url().optional(),
  durationDays: z.coerce.number().refine((d) => (AD_DURATION_OPTIONS as readonly number[]).includes(d), {
    message: "Pick one of the offered durations.",
  }),
});

export const ambientMomentSchema = z.object({
  imageUrl: z.string().url(),
  caption: z.string().trim().max(120).optional().default(""),
});

export const storySchema = z.object({
  mediaType: z.enum(["IMAGE", "VIDEO", "EMBED"]),
  // Required for IMAGE/VIDEO, absent for EMBED — createStory enforces the
  // actual per-mediaType requirement imperatively, same pattern postSchema
  // already uses for its own EMBED case (see mediaUrls/videoUrl there).
  mediaUrl: z.string().url().optional(),
  mediaThumbnailUrl: z.string().url().optional(),
  // EMBED only — raw pasted link, input to parseVideoEmbedUrl() server-side
  // (only the parsed provider+id is ever stored, never this raw string).
  // Same field/purpose as postSchema's own embedUrl.
  embedUrl: z.string().url().optional(),
  // 2000 so a long text story's full text can ride along as its caption (see src/lib/story-text.ts); the media
  // composer's own caption input still caps at 200 client-side.
  caption: z.string().trim().max(2000).optional().default(""),
  // VIDEO only: the composer's probed length, rounded like postSchema's (a native picker can send a fraction). A
  // routing hint for a later repost to Feed/Muse (actions/story-reshare.ts), not a security boundary; absent when the
  // device couldn't read it.
  videoDurationSeconds: z.coerce.number().positive().max(86_400).transform(Math.round).optional(),
});

export const museSchema = z.object({
  caption: z.string().trim().max(200).optional().default(""),
  mediaType: z.enum(["VIDEO", "EMBED"]).optional().default("VIDEO"),
  // Required for VIDEO, absent for EMBED — same imperative-enforcement
  // pattern as storySchema's own mediaUrl above.
  videoUrl: z.string().url().optional(),
  videoThumbnailUrl: z.string().url().optional(),
  // EMBED only — see storySchema's own embedUrl.
  embedUrl: z.string().url().optional(),
  // Client-probed <video>.duration, same non-authoritative routing-hint
  // status as postSchema's own videoDurationSeconds — createMuse re-checks
  // it server-side against MAX_MUSE_VIDEO_DURATION_SECONDS regardless. The
  // 300 below is duplicated from that constant (src/lib/storage.ts), not
  // imported — this file is also bundled client-side (e.g. report-form.tsx),
  // and storage.ts pulls in the AWS S3 SDK + node:crypto, which broke the
  // webpack production build (Netlify forces --webpack; see netlify.toml)
  // with "node:crypto ... Unhandled scheme" once this file imported it.
  // Same reasoning post-composer.tsx's own MAX_UPLOAD_VIDEO_SECONDS
  // duplicate and muse-composer.tsx's MAX_MUSE_SECONDS already document.
  // Required for VIDEO, absent for EMBED — an embed's actual video has no
  // known duration this app controls (see Muse.mediaType's own doc comment).
  videoDurationSeconds: z.coerce.number().int().min(1).max(300).optional(),
  // Set only when the creator chose "use this audio instead" in
  // MuseComposer — absent (not just empty) means "use the video's own
  // sound," never a mix of both. See Muse.audioUrl's schema comment.
  audioUrl: z.string().url().optional(),
});

export const screenshotTargetSchema = z.object({
  type: z.enum(["post", "story", "conversation", "profile"]),
  id: z.string().min(1).max(64),
});

export const notificationIdSchema = z.string().min(1).max(64);

export const notificationIdsSchema = z.array(notificationIdSchema).min(1).max(200);

// A same-origin path only: one leading "/" (not "//", which a browser reads
// as another host) and no backslash (which some treat as a "/").
export const notificationTargetSchema = z
  .string()
  .max(500)
  .refine((url) => url.startsWith("/") && !url.startsWith("//") && !url.includes("\\"));

export const connectionRequestSchema = z.object({
  targetId: z.string().cuid(),
  intentTag: z.enum(intentTagValues),
});

export const messageSchema = z
  .object({
    conversationId: z.string().cuid().optional(),
    recipientId: z.string().cuid().optional(),
    content: z.string().trim().max(4000).optional().default(""),
    mediaType: z.enum(["NONE", "AUDIO", "VIDEO", "IMAGE", "GIF"]).optional().default("NONE"),
    mediaUrl: z.string().url().optional(),
    mediaThumbnailUrl: z.string().url().optional(),
    // A file in the private chat bucket (Phase 2): keys, never URLs. sendMessage decides which form the chat takes.
    mediaKey: z.string().max(200).optional(),
    mediaThumbnailKey: z.string().max(200).optional(),
    replyToMessageId: z.string().cuid().optional(),
  })
  // A message needs text or a voice/video/photo attachment — never neither.
  .refine((data) => data.content.length > 0 || data.mediaType !== "NONE", {
    message: "A message needs text or a voice/video/photo attachment.",
    path: ["content"],
  });

/**
 * A new checklist message (sendMessage's `checklist` field, JSON): loose raw bounds here; the exact limits (title 40,
 * item 80, 30 items, blank rows dropped) are applied by normalizeChecklistInput (src/lib/shopping-list.ts).
 */
export const checklistInputSchema = z.object({
  title: z.string().max(400),
  items: z.array(z.string().max(800)).min(1).max(SHOPPING_LIST_MAX_ITEMS),
});

/** Adding a row to, or rewriting a row of, a checklist (src/app/actions/checklists.ts). */
export const checklistItemTextSchema = z.object({
  text: z.string().trim().min(1).max(SHOPPING_LIST_ITEM_MAX),
});

/** forwardMessage: which message, and which of the caller's chats (at most FORWARD_MAX_RECIPIENTS). Never the text. */
export const forwardMessageSchema = z.object({
  messageId: z.string().cuid(),
  conversationIds: z.array(z.string().cuid()).min(1).max(FORWARD_MAX_RECIPIENTS),
});

export const groupChatSchema = z.object({
  name: z.string().trim().min(2).max(60),
  // No upper bound — group size is unlimited. Still naturally bounded by
  // requiring every id to be an actual accepted connection of the creator
  // (see createGroupChat's acceptedCount check) and by the groupChatCreate
  // rate limiter.
  memberIds: z.array(z.string().cuid()).min(2),
  discoverable: z.boolean(),
});

export const groupNameSchema = groupChatSchema.pick({ name: true });

// For addGroupMembers (adding connections to an already-created group) —
// same id shape as groupChatSchema.memberIds, but no minimum, since adding
// just one more member at a time is the normal case.
export const addGroupMembersSchema = z.object({
  memberIds: z.array(z.string().cuid()).min(1),
});

export const correctionSchema = z.object({
  correctedText: z.string().trim().min(1).max(4000),
});

export const reportSchema = z.object({
  targetType: z.enum(["USER", "POST", "MESSAGE", "CIRCLE", "COLLAB_POST", "COMMENT", "GIFT", "CHALLENGE"]),
  targetId: z.string().cuid(),
  // No reportedUserId: whom a report is about is derived on the server from the target (src/lib/report-target.ts).
  reasonCategory: z.enum(reportReasonCategoryValues).optional().default("OTHER"),
  reason: z.string().trim().min(10).max(1000),
});

const commentBaseSchema = z.object({
  postId: z.string().cuid(),
  parentId: z.string().cuid().optional(),
  content: z.string().trim().max(1000).optional().default(""),
  // Giphy-hosted GIF, picked via the GIF button — validated as a real
  // Giphy URL server-side (isGiphyUrl) before ever being stored, comments
  // have no upload flow of their own to trust otherwise.
  gifUrl: z.string().url().optional(),
  // A real upload to this app's own bucket (kind "comment-audio") — unlike
  // gifUrl, trusted the same way message mediaUrl is (the presigned-upload
  // step is the actual trust boundary; see createComment's
  // verifyUploadedSize call).
  audioUrl: z.string().url().optional(),
  // Video comment — same fields/semantics as postSchema's own
  // videoUrl/videoThumbnailUrl/videoDurationSeconds (see there for the full
  // rationale); createComment applies the same strict media-moderation
  // policy posts use for video, not audioUrl's lenient no-scan gap.
  videoUrl: z.string().url().optional(),
  videoThumbnailUrl: z.string().url().optional(),
  videoDurationSeconds: z.coerce.number().int().positive().optional(),
});

export const commentSchema = commentBaseSchema.refine(
  (data) => data.content.length > 0 || !!data.gifUrl || !!data.audioUrl || !!data.videoUrl,
  { message: "Comment must have text, a GIF, a voice clip, or a video." },
);

export const editCommentSchema = commentBaseSchema.pick({ content: true }).extend({
  content: z.string().trim().min(1).max(1000),
});

export const repostSchema = z.object({
  postId: z.string().cuid(),
  caption: z.string().trim().max(500).optional().default(""),
});

export const shareToCircleSchema = z.object({
  postId: z.string().cuid(),
  circleId: z.string().cuid(),
  caption: z.string().trim().max(500).optional().default(""),
});

export const liveStreamTitleSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    circleId: z.string().cuid().optional(),
    // "Who can watch" set to one specific person instead — mutually
    // exclusive with circleId, see the .refine() below.
    targetUserId: z.string().cuid().optional(),
    // "Only the people I selected" (LiveStream.selectedOnly, src/lib/live-audience.ts): exclusive with both of the
    // above; startLiveStream also requires at least one person picked.
    selectedOnly: z.boolean().optional().default(false),
  })
  .refine((data) => [data.circleId, data.targetUserId, data.selectedOnly || undefined].filter(Boolean).length <= 1, {
    message: "A stream can be scoped to a Circle, a specific person or the selected people, only one of them.",
  });

/** GUEST/COHOST request a stage slot (see joinLiveStream); omitted/undefined means watch-only. */
export const liveStreamJoinRoleSchema = z.enum(["GUEST", "COHOST"]).optional();

export const liveStreamCommentSchema = z.object({
  content: z.string().trim().min(1).max(300),
});

export const moderationActionSchema = z.object({
  reportId: z.string().cuid(),
  action: z.enum([
    "WARN",
    "SUSPEND",
    "BAN",
    "REMOVE_CONTENT",
    "REPORT_DISMISSED",
    "REPORT_RESOLVED",
  ]),
  note: z.string().trim().min(5).max(1000),
});

export const adminDeleteUserSchema = z.object({
  userId: z.string().cuid(),
  confirmHandle: z.string().trim().min(1),
  reason: z.string().trim().min(5).max(1000),
});

export const transcribeAudioSchema = z.object({
  key: z.string().min(1),
});

export const flaggedContentActionSchema = z.object({
  contentType: z.enum(["POST", "COMMENT", "MUSE"]),
  contentId: z.string().cuid(),
  decision: z.enum(["APPROVE", "REMOVE"]),
});

// View-once photo/video messages (actions/view-once.ts). Sizes are re-checked against the real object after upload.
export const viewOnceUploadSchema = z.object({
  conversationId: z.string().cuid(),
  contentType: z.string().trim().min(1).max(100),
  size: z.number().int().positive(),
});

export const viewOnceSendSchema = z.object({
  conversationId: z.string().cuid(),
  objectKey: z.string().trim().min(1).max(500),
  frameKey: z.string().trim().min(1).max(500).optional(),
  mediaType: z.enum(["IMAGE", "VIDEO"]),
  replyToMessageId: z.string().cuid().optional(),
});

export const viewOnceMessageIdSchema = z.string().cuid();

// Hidden chats (actions/hidden-chats.ts). The PIN is 4-8 digits; the pattern lives with the other rules.
export const hiddenPinSchema = z.string().regex(HIDDEN_PIN_PATTERN);

const newHiddenPin = { newPin: hiddenPinSchema, confirmPin: z.string().max(8) };
const pinsMatch = (d: { newPin: string; confirmPin: string }) => d.newPin === d.confirmPin;

export const setHiddenPinSchema = z.object(newHiddenPin).refine(pinsMatch, { path: ["confirmPin"] });

export const changeHiddenPinSchema = z
  .object({ currentPin: hiddenPinSchema, ...newHiddenPin })
  .refine(pinsMatch, { path: ["confirmPin"] });

export const resetHiddenPinSchema = z
  .object({ accountPassword: z.string().min(1).max(72), ...newHiddenPin })
  .refine(pinsMatch, { path: ["confirmPin"] });

export const resetHiddenPinWithCodeSchema = z
  .object({
    challengeId: z.string().min(1).max(64),
    code: z.string().trim().regex(/^\d{4,10}$/),
    ...newHiddenPin,
  })
  .refine(pinsMatch, { path: ["confirmPin"] });

export const hiddenConversationIdSchema = z.string().cuid();

// /admin/system's app update card (actions/app-version.ts). Raw form strings, empty meaning "not set"; what each must
// look like (a build number, a version, a store link) and how they relate is checkAppVersionPolicy in app-version.ts.
export const appVersionPolicyFormSchema = z.object({
  platform: z.enum(APP_PLATFORMS),
  enabled: z.boolean(),
  iosAutoDetect: z.boolean(),
  latestBuild: z.string().trim().max(12),
  minBuild: z.string().trim().max(12),
  latestVersion: z.string().trim().max(32),
  message: z.string().trim().max(MESSAGE_MAX_LENGTH),
  storeUrl: z.string().trim().max(500),
  appStoreId: z.string().trim().max(20),
  // The minBuild value typed again in the force-update confirmation; must match a new or changed minBuild.
  confirmMinBuild: z.string().trim().max(12),
});

export const appUpdateNoticeSchema = z.object({
  platform: z.enum(APP_PLATFORMS),
  includeUnknownBuild: z.boolean(),
});

// Polls (actions/polls.ts). Shapes only: option counts, duplicates, future times and what an edit does to existing
// votes are the pure rules in src/lib/polls.ts. Times are ISO instants (the form reads its UTC inputs into them).
const pollOptionInputSchema = z.object({
  id: z.string().cuid().optional(),
  text: z.string().max(POLL_OPTION_TEXT_MAX * 2).nullish(),
  startsAt: z.string().datetime().nullish(),
});

const pollTextFields = {
  question: z.string().trim().min(3).max(POLL_QUESTION_MAX),
  description: z
    .string()
    .trim()
    .max(POLL_DESCRIPTION_MAX)
    .nullish()
    .transform((value) => value || null),
  closesAt: z.string().datetime().nullish(),
  options: z.array(pollOptionInputSchema).max(POLL_OPTIONS_MAX * 2),
};

export const pollCreateSchema = z.object({
  circleId: z.string().cuid().nullish(),
  channelId: z.string().cuid().nullish(),
  collabId: z.string().cuid().nullish(),
  kind: z.enum(["GENERAL", "SCHEDULE"]),
  allowMultiple: z.boolean(),
  ...pollTextFields,
});

export const pollUpdateSchema = z.object(pollTextFields);

export const pollIdSchema = z.string().cuid();

export const pollVoteSchema = z.array(z.string().cuid()).max(POLL_OPTIONS_MAX);

// A page of polls (loadPolls): one parent, an optional cursor (the last poll shown: its creation time and id) and the
// direction. The cursor is only a position; which polls the viewer may see is decided on the server.
export const pollListSchema = z.object({
  circleId: z.string().cuid().nullish(),
  collabId: z.string().cuid().nullish(),
  cursor: z.object({ createdAt: z.string().datetime(), id: z.string().cuid() }).nullish(),
  mode: z.enum(["older", "through"]),
});

// Circle events (actions/circle-events.ts). Ids are only ids: whether the viewer may see or touch the event is
// decided on the server (circle-events-data.ts).
export const circleEventIdSchema = z.string().cuid();

// "Coming up" on a Circle page: the cursor is the last event shown (its start and id).
export const circleEventListSchema = z.object({
  circleId: z.string().cuid(),
  cursor: z.object({ eventAt: z.string().datetime(), id: z.string().cuid() }).nullish(),
});

// "Load more" on a Circle's member lists (loadCircleMembers, actions/circles.ts; paging rules in lib/circle-members.ts).
// channelId: a private channel's access picker asks for its per-member access flags with each page.
export const circleMemberListSchema = z.object({
  circleId: z.string().cuid(),
  cursor: z.object({ joinedAt: z.string().datetime(), id: z.string().cuid() }).nullish(),
  channelId: z.string().cuid().nullish(),
});

// A bring-list item's text before normalizeBringItemText (lib/circle-events.ts) trims it and enforces the real limit.
export const bringItemTextSchema = z.string().max(EVENT_BRING_ITEM_MAX_LENGTH * 4);

// Cancelling / rescheduling a Circle event: an optional reason (normalizeEventChangeReason in lib/circle-events.ts
// trims it and enforces the real limit), the new start as an ISO instant, and whether a cancel also stops the repeat.
export const eventCancelSchema = z.object({
  reason: z.string().max(EVENT_CHANGE_REASON_MAX_LENGTH * 4).nullish(),
  stopSeries: z.boolean().optional(),
});
export const eventRescheduleSchema = z.object({
  eventAt: z.string().datetime(),
  reason: z.string().max(EVENT_CHANGE_REASON_MAX_LENGTH * 4).nullish(),
});

// Organizer tools (actions/circle-event-organizer.ts). An update's text before normalizeAnnouncementText
// (lib/circle-event-organizer.ts) trims it and enforces the real limit; who is checked in and whether; the walk-in
// search as typed; what an export covers.
export const eventAnnouncementSchema = z.object({
  text: z.string().max(EVENT_ANNOUNCEMENT_MAX_LENGTH * 4),
});
export const eventAttendanceSchema = z.object({
  userId: z.string().cuid(),
  attended: z.boolean(),
});
export const eventWalkInSearchSchema = z.object({
  query: z.string().max(200),
});
export const eventExportSchema = z.object({
  scope: z.enum(["event", "series"]),
});
// Editing an organizer update: the same text rules as posting one.
export const eventAnnouncementEditSchema = eventAnnouncementSchema;

// setRsvp (actions/rsvp.ts): the event post and the caller's reply, or null to take it back.
export const rsvpSetSchema = z.object({
  postId: z.string().min(1).max(64),
  status: z.enum(RSVP_STATUSES).nullable(),
});

// Repeat for a new Circle event (createPost): the frequency and exactly one end, either a number of occurrences or a
// date. buildSeriesRule (lib/event-recurrence.ts) checks the limits; this only parses.
export const eventRepeatSchema = z.object({
  frequency: z.enum(EVENT_REPEAT_FREQUENCIES),
  count: z.coerce.number().int().optional(),
  until: z.coerce.date().optional(),
});

/** "Send to a friend" in the share sheets: which of the caller's chats (1 to SHARE_MAX_RECIPIENTS; duplicates are dropped later). */
export const shareToChatsSchema = z.array(z.string().cuid()).min(1).max(SHARE_MAX_RECIPIENTS);
