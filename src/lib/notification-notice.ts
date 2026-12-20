import type { MatchGame } from "@/lib/games/matches";
import type { pagesEn } from "@/lib/i18n/en/pages";
import { format } from "@/lib/i18n/locales";

// The system notices a bell row can carry (Notification.messageData), as data rather than English prose, so they can
// be worded in whichever language the reader has when they read them, and in the recipient's language in the push sent
// with them. Pure and client-safe: notification-row.tsx decodes and words a row with it.

type NoticeText = typeof pagesEn.notifications.notices;

/** The two-player match games a turn or finish notice can name (matches.ts MATCH_GAMES; a test keeps them equal). */
export const NOTICE_GAMES = ["fourInARow", "chess", "pool", "snooker", "wordTiles", "ticTacToe", "bowling"] as const satisfies readonly MatchGame[];
export type NoticeGame = (typeof NOTICE_GAMES)[number];

/**
 * How a finished match stands for the person told: the mover's, the reader's, a draw, no result; or `resigned`: the actor
 * resigned (resignMatch), so the game is the reader's. A bundle that predates an outcome decodes it as null (generic text).
 */
export const GAME_OVER_OUTCOMES = ["theirs", "yours", "draw", "ended", "resigned"] as const;
export type GameOverOutcome = (typeof GAME_OVER_OUTCOMES)[number];

function isNoticeGame(value: string): value is NoticeGame {
  return (NOTICE_GAMES as readonly string[]).includes(value);
}

function isGameOverOutcome(value: string): value is GameOverOutcome {
  return (GAME_OVER_OUTCOMES as readonly string[]).includes(value);
}

export type Notice =
  | { kind: "video_flagged"; categories: string[] }
  | { kind: "recording_failed" }
  | { kind: "recording_flagged"; categories: string[] }
  // A coalesced NEW_MEMBER_JOINED row (src/lib/new-member-alerts.ts): the actor and `others` more people just joined.
  | { kind: "new_members"; others: number }
  // The celebrant's combined BIRTHDAY_WISHES row (src/lib/birthday-wish-server.ts): the actor and `others` more people
  // wished them a happy birthday.
  | { kind: "birthday_wishes"; others: number }
  // A HOLIDAY_TODAY row (src/lib/holidays-data.ts): "Today is <holiday> in <country>", both names already in the
  // recipient's language when it was sent (the dataset's holiday names aren't in the dictionaries).
  | { kind: "holiday"; holiday: string; country: string }
  // A GIFT_RECEIVED row (src/lib/gift-delivery.ts): the actor sent you <gift>, the gift's name already in the
  // recipient's language when it was delivered (like a holiday's name).
  | { kind: "gift_received"; gift: string }
  // A GAME_MATCH_TURN row (notifyMatchTurn, src/lib/games/matches-data.ts) that isn't about a move: the actor accepted
  // the recipient's invite (a Play again included) and the recipient moves first; the actor started the next game of
  // their best of three and the recipient moves first; the actor left a Word Tiles group game and it is now the
  // recipient's turn.
  | { kind: "game_accepted_you_first" }
  | { kind: "game_next_you_first" }
  | { kind: "game_left_your_turn" }
  // A GAME_MATCH_TURN row about a move: the actor moved in the recipient's game of `game` ("dropped a disc in your game
  // of Four in a Row"), or that move finished it, `outcome` seen from the recipient's side; `resigned`: the actor resigned
  // it ("resigned your game of Chess: it's yours").
  | { kind: "game_turn"; game: NoticeGame }
  | { kind: "game_over"; game: NoticeGame; outcome: GameOverOutcome }
  // A throw in a Bowling Quick game (three throws each, matches.ts matchMoveNotice): "took a throw in your quick game of
  // Bowling". Its finish is an ordinary game_over:bowling. A bundle that predates it decodes it as null (generic text).
  | { kind: "game_turn_bowling_quick" }
  // A Word Tiles group game passed the turn to the recipient because a seat was removed by someone other than the named
  // actor (an account gone, or a player no longer eligible): worded without the actor's name (noticeStandsAlone).
  | { kind: "game_player_left_your_turn" };

const BARE_KINDS = [
  "recording_failed",
  "game_accepted_you_first",
  "game_next_you_first",
  "game_left_your_turn",
  "game_player_left_your_turn",
  "game_turn_bowling_quick",
] as const;
type BareKind = (typeof BARE_KINDS)[number];

function isBareKind(kind: string): kind is BareKind {
  return (BARE_KINDS as readonly string[]).includes(kind);
}

// A category key is one token of a moderation reason ("sexual", "violence/graphic", "profanity"): never a comma.
export function encodeNotice(notice: Notice): string {
  if (
    notice.kind === "recording_failed" ||
    notice.kind === "game_accepted_you_first" ||
    notice.kind === "game_next_you_first" ||
    notice.kind === "game_left_your_turn" ||
    notice.kind === "game_player_left_your_turn" ||
    notice.kind === "game_turn_bowling_quick"
  ) {
    return notice.kind;
  }
  if (notice.kind === "game_turn") return `game_turn:${notice.game}`;
  if (notice.kind === "game_over") return `game_over:${notice.game}:${notice.outcome}`;
  // Names can hold any character, so they travel as a JSON array.
  if (notice.kind === "holiday") return `holiday:${JSON.stringify([notice.holiday, notice.country])}`;
  if (notice.kind === "gift_received") return `gift_received:${JSON.stringify([notice.gift])}`;
  if (notice.kind === "new_members" || notice.kind === "birthday_wishes") return `${notice.kind}:${notice.others}`;
  return `${notice.kind}:${notice.categories.join(",")}`;
}

/** Null for anything it doesn't recognise, so the row falls back to its stored English `message`. */
export function decodeNotice(data: string | null | undefined): Notice | null {
  if (!data) return null;
  const colon = data.indexOf(":");
  const kind = colon === -1 ? data : data.slice(0, colon);
  const categories = colon === -1 ? [] : data.slice(colon + 1).split(",").filter(Boolean);
  if (isBareKind(kind)) return colon === -1 ? { kind } : null;
  if (kind === "game_turn" || kind === "game_over") return colon === -1 ? null : decodeGameNotice(kind, data.slice(colon + 1));
  if (kind === "holiday") return colon === -1 ? null : decodeHoliday(data.slice(colon + 1));
  if (kind === "gift_received") return colon === -1 ? null : decodeGiftReceived(data.slice(colon + 1));
  if (kind === "new_members" || kind === "birthday_wishes") {
    const others = colon === -1 ? NaN : Number(data.slice(colon + 1));
    return Number.isSafeInteger(others) && others > 0 ? { kind, others } : null;
  }
  if (kind === "video_flagged" || kind === "recording_flagged") return { kind, categories };
  return null;
}

function decodeGameNotice(kind: "game_turn" | "game_over", rest: string): Notice | null {
  const [game, outcome, ...extra] = rest.split(":");
  if (!isNoticeGame(game) || extra.length > 0) return null;
  if (kind === "game_turn") return outcome === undefined ? { kind, game } : null;
  return outcome !== undefined && isGameOverOutcome(outcome) ? { kind, game, outcome } : null;
}

function decodeHoliday(json: string): Notice | null {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [holiday, country] = parsed;
    if (typeof holiday !== "string" || typeof country !== "string" || !holiday || !country) return null;
    return { kind: "holiday", holiday, country };
  } catch {
    return null;
  }
}

function decodeGiftReceived(json: string): Notice | null {
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed) || parsed.length !== 1) return null;
    const [gift] = parsed;
    return typeof gift === "string" && gift ? { kind: "gift_received", gift } : null;
  } catch {
    return null;
  }
}

/** A category's name in `t`, or a readable form of a key the dictionary doesn't have (as the English has always done). */
export function categoryName(key: string, t: NoticeText): string {
  return (t.categories as Record<string, string>)[key] ?? key.replace(/[_/]/g, " ");
}

/** Whether the notice is a whole sentence of its own, shown and pushed without the actor's name in front. */
export function noticeStandsAlone(notice: Notice | null): boolean {
  return notice?.kind === "game_player_left_your_turn";
}

const GAME_OVER_TEXT = {
  theirs: "gameOverTheirs",
  yours: "gameOverYours",
  draw: "gameOverDraw",
  ended: "gameOverEnded",
  resigned: "gameOverResigned",
} as const satisfies Record<GameOverOutcome, keyof NoticeText>;

/** The notice's sentence in the language `t` and `listSeparator` are in. */
export function noticeText(notice: Notice, t: NoticeText, listSeparator: string): string {
  if (notice.kind === "recording_failed") return t.recordingFailed;
  if (notice.kind === "game_accepted_you_first") return t.gameAcceptedYouFirst;
  if (notice.kind === "game_next_you_first") return t.gameNextYouFirst;
  if (notice.kind === "game_left_your_turn") return t.gameLeftYourTurn;
  if (notice.kind === "game_player_left_your_turn") return t.gamePlayerLeftYourTurn;
  if (notice.kind === "game_turn") return t.gameTurn[notice.game];
  if (notice.kind === "game_turn_bowling_quick") return t.gameTurnBowlingQuick;
  if (notice.kind === "game_over") return format(t[GAME_OVER_TEXT[notice.outcome]], { game: t.gameOf[notice.game] });
  if (notice.kind === "new_members") {
    return notice.others === 1 ? t.newMembersOne : format(t.newMembersMany, { count: String(notice.others) });
  }
  if (notice.kind === "birthday_wishes") {
    return notice.others === 1 ? t.birthdayWishesOne : format(t.birthdayWishesMany, { count: String(notice.others) });
  }
  if (notice.kind === "holiday") return format(t.holidayToday, { holiday: notice.holiday, country: notice.country });
  if (notice.kind === "gift_received") return format(t.giftReceived, { gift: notice.gift });
  const names = [...new Set(notice.categories.map((key) => categoryName(key, t)))];
  const reasons = names.join(listSeparator);
  if (notice.kind === "video_flagged") {
    return names.length === 0 ? t.videoFlagged : format(t.videoFlaggedReasons, { reasons });
  }
  return names.length === 0 ? t.recordingFlagged : format(t.recordingFlaggedReasons, { reasons });
}
