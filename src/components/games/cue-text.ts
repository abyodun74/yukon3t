// Plain-language sentences for the cue games (Pool and Snooker, Games hub Phase 5), shared by the solo board and the
// shared-match screen: a ball's spoken name, what one shot did (for the polite live region, so a screen reader user
// hears what happened each shot: what was touched first, what went in, any foul, groups chosen, balls put back, and
// whose shot is next), and the current "ball on" / group line. Never colour alone: pool balls are named by number and
// solid/stripe, snooker colours by name and their place in the clearing order.

import { format } from "@/lib/i18n/locales";
import type { gamesEn } from "@/lib/i18n/en/games";
import { ballsOn, isSnookerRed, poolGroupOf, POOL_EIGHT, type CueState, type ShotSummary, type Side } from "@/lib/games/cue/rules";
import type { CueGameKey } from "@/lib/games/cue/table";

type Words = typeof gamesEn;
export type CueActor = { kind: "you" | "computer" | "them"; name?: string };

const COLOURS = ["yellow", "green", "brown", "blue", "pink", "black"] as const;

export function cueBallName(words: Words, game: CueGameKey, id: number): string {
  if (id === 0) return words.cue.cueBall;
  if (game === "pool") {
    if (id === POOL_EIGHT) return words.pool.ballEight;
    return format(poolGroupOf(id) === "solids" ? words.pool.ballSolid : words.pool.ballStripe, { n: String(id) });
  }
  if (isSnookerRed(id)) return words.snooker.red;
  return format(words.snooker.colourBall, { colour: words.snooker.colours[COLOURS[id - 7]], n: String(id - 6) });
}

function names(words: Words, game: CueGameKey, ids: readonly number[]): string {
  return ids.map((id) => cueBallName(words, game, id)).join(", ");
}

function actorWords(words: Words, actor: CueActor) {
  return words.cue.announce[actor.kind];
}

/** What a shot did, then whose shot is next (or nothing when it ended the game: the result is said apart). */
export function describeCueShot(
  words: Words,
  game: CueGameKey,
  summary: ShotSummary,
  shooter: CueActor,
  next: CueActor,
  after: CueState,
  viewerSide: Side,
  other: CueActor,
): string {
  const a = actorWords(words, shooter);
  const name = { name: shooter.name ?? "" };
  const parts: string[] = [];
  parts.push(summary.firstHit === null ? words.cue.announce.noContact : format(a.hit, { ...name, ball: cueBallName(words, game, summary.firstHit) }));
  const inBalls = [...summary.potted, ...(summary.cuePotted ? [0] : [])];
  parts.push(inBalls.length ? format(words.cue.announce.potted, { balls: names(words, game, inBalls) }) : words.cue.announce.nothingPotted);
  if (summary.foul) parts.push(words.cue.fouls[summary.foul]);
  if (summary.groupChosen) parts.push(format(words.pool.chose[shooter.kind], { ...name, group: words.pool.groups[summary.groupChosen] }));
  if (summary.respotted.length) parts.push(format(words.cue.announce.respotted, { balls: names(words, game, summary.respotted) }));
  if (!summary.end && !after.over) {
    if (summary.continues) parts.push(format(a.again, name));
    else {
      const n = actorWords(words, next);
      parts.push(format(n.turn, { name: next.name ?? "" }));
      if (after.inHand) parts.push(format(n.inHand, { name: next.name ?? "" }));
    }
    const status = cueStatusLine(words, after, viewerSide, other);
    if (status) parts.push(status);
  }
  return parts.join(" ");
}

/**
 * The line under the table: pool groups (the viewer's own, side `viewerSide`, and the other side's) or open table / on
 * the 8; snooker's ball on.
 */
export function cueStatusLine(words: Words, state: CueState, viewerSide: Side = 0, other?: CueActor): string {
  if (state.over) return "";
  if (state.game === "snooker") {
    if (state.phase === "red") return words.snooker.ballOn.red;
    if (state.phase === "colour") return words.snooker.ballOn.colour;
    const on = ballsOn(state)[0];
    return on ? format(words.snooker.ballOn.sequence, { colour: words.snooker.colours[COLOURS[on - 7]] }) : "";
  }
  if (!state.groups) return words.pool.openTable;
  const mine = state.groups[viewerSide];
  const mineLeft = state.balls.some((b) => b.on && poolGroupOf(b.id) === mine);
  const own = mineLeft ? format(words.pool.groupYou, { group: words.pool.groups[mine] }) : words.pool.onEight;
  const theirs = state.groups[viewerSide === 0 ? 1 : 0];
  const otherText =
    other?.kind === "computer"
      ? format(words.pool.groupComputer, { group: words.pool.groups[theirs] })
      : other?.kind === "them"
        ? format(words.pool.groupThem, { name: other.name ?? "", group: words.pool.groups[theirs] })
        : "";
  return [own, otherText].filter(Boolean).join(" ");
}

/** The balls still on the table, grouped for the list under the board. */
export function cueBallsOnTable(words: Words, state: CueState): string {
  const ids = state.balls.filter((b) => b.on && b.id !== 0).map((b) => b.id);
  if (state.game === "snooker") {
    const reds = ids.filter(isSnookerRed).length;
    const colours = ids.filter((id) => !isSnookerRed(id));
    const parts = reds ? [`${reds} × ${words.snooker.red}`] : [];
    return [...parts, ...colours.map((id) => cueBallName(words, "snooker", id))].join(", ");
  }
  return ids.map((id) => cueBallName(words, "pool", id)).join(", ");
}
