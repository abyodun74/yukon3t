// Bowling's words built from the dictionary (Games hub Phase 10): which pins stand, and what a throw did, for the polite
// live region and the lane's label. Pure: no React, no clocks. Pins are named by their standard numbers (1 at the front,
// 7 to 10 across the back row).

import { format } from "@/lib/i18n/locales";
import { countPins } from "@/lib/games/bowling/physics";
import type { BowlingGame, BowlingThrow } from "@/lib/games/bowling/game";
import type { gamesEn } from "@/lib/i18n/en/games";

type BowlingWords = (typeof gamesEn)["bowling"];

/** The standing pins' numbers, in order ("1, 3, 6"). */
export function pinList(mask: number): string {
  const out: number[] = [];
  for (let i = 0; i < 10; i++) if (mask & (1 << i)) out.push(i + 1);
  return out.join(", ");
}

/** "Ana: strike!" / "Ana: 7 down. Left standing: 4, 7, 10." / "Ana: in the gutter." ... */
export function describeThrow(t: BowlingWords, name: string, thrown: BowlingThrow, fresh: boolean): string {
  const down = countPins(thrown.down);
  const left = thrown.before & ~thrown.down;
  const all = left === 0;
  let text: string;
  if (all && fresh) text = format(t.announce.strike, { name });
  else if (all) text = format(t.announce.spare, { name });
  else if (thrown.gutter && down === 0) text = format(t.announce.gutter, { name });
  else if (down === 0) text = format(t.announce.none, { name });
  else text = format(t.announce.down, { name, n: down });
  if (!all) text = `${text} ${format(t.announce.left, { pins: pinList(left) })}`;
  return text;
}

/** The sentence for a position across the lane (mm, + to the bowler's right). */
export function positionText(t: BowlingWords, x: number): string {
  if (x === 0) return t.controls.positionCentre;
  const cm = Math.round(Math.abs(x) / 10);
  return format(x < 0 ? t.controls.positionLeft : t.controls.positionRight, { n: cm });
}

/** The sentence for an aim (hundredths of a degree, + to the right). */
export function aimText(t: BowlingWords, a: number): string {
  if (a === 0) return t.controls.aimStraight;
  const deg = (Math.abs(a) / 100).toFixed(1);
  return format(a < 0 ? t.controls.aimLeft : t.controls.aimRight, { n: deg });
}

export function curveText(t: BowlingWords, h: number): string {
  if (h === 0) return t.controls.curveNone;
  return format(h < 0 ? t.controls.curveLeft : t.controls.curveRight, { n: Math.abs(h) });
}

/** Each player's pin counts after the first `shown` throws (the scoresheet waits for a throw's playback). */
export function countsAfter(game: BowlingGame, shown: number): number[][] {
  const counts = Array.from({ length: game.players }, () => [] as number[]);
  for (const th of game.throws.slice(0, Math.max(0, shown))) counts[th.player].push(countPins(th.down));
  return counts;
}
