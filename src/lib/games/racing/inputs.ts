// Ghost Racing input streams (Games hub Phase 8), pure and client-safe. A run is one quantised input per tick: steer
// -3..3 and one pedal (coast, accelerate, brake), 21 combinations, each written as one letter "a".."u"
// (letter = (steer + 3) * 3 + pedal). The stream is run-length encoded: a letter followed by how many ticks it lasts when
// that is 2 or more ("j120k3j" = 120 ticks of j, 3 of k, 1 of j). There is exactly ONE spelling of every stream (the
// canonical form): a count is never 0 or 1, never has a leading zero, and two runs in a row never repeat a letter;
// anything else is refused. This is what a run sends to be checked, what a shared ghost stores, and what the board
// replays as a ghost. Caps: RACING_MAX_STREAM_CHARS characters (Zod and decode) and RACING_MAX_TICKS ticks (sim.ts).
// Tests: inputs.test.ts (round trip fuzz, canonical form, caps).

import { RACING_MAX_TICKS, STEER_MAX, type Pedal } from "@/lib/games/racing/sim";

/** Longest stream accepted (characters). A real run changes input every few ticks at most; this allows ~4,000 changes. */
export const RACING_MAX_STREAM_CHARS = 20000;

export const INPUT_SYMBOLS = 21;
const A = "a".charCodeAt(0);

export type TickInput = { steer: number; pedal: Pedal };

/** The symbol (0..20) of one tick's input. */
export function inputSymbol(steer: number, pedal: Pedal): number {
  return (steer + STEER_MAX) * 3 + pedal;
}

export function symbolInput(symbol: number): TickInput {
  return { steer: Math.floor(symbol / 3) - STEER_MAX, pedal: (symbol % 3) as Pedal };
}

/** A canonical stream: runs of a letter a-u, each with an optional count of 2 or more, no letter repeated in a row. */
export const STREAM_PATTERN = /^(?:[a-u](?:[2-9]|[1-9][0-9]+)?)+$/;

/** Encodes per-tick symbols (0..20) as a canonical stream. */
export function encodeInputs(symbols: ArrayLike<number>): string {
  let out = "";
  let i = 0;
  while (i < symbols.length) {
    const sym = symbols[i];
    let j = i + 1;
    while (j < symbols.length && symbols[j] === sym) j++;
    const count = j - i;
    out += String.fromCharCode(A + sym) + (count > 1 ? String(count) : "");
    i = j;
  }
  return out;
}

/**
 * Decodes a stream into per-tick symbols, or null for anything that isn't the canonical spelling of a stream of at most
 * `maxTicks` ticks (too long, unknown letters, counts of 0/1, leading zeros, a letter repeated in a row, empty).
 */
export function decodeInputs(stream: string, maxTicks: number = RACING_MAX_TICKS): Uint8Array | null {
  if (typeof stream !== "string" || stream.length === 0 || stream.length > RACING_MAX_STREAM_CHARS) return null;
  if (!STREAM_PATTERN.test(stream)) return null;
  const runs: [number, number][] = [];
  let total = 0;
  let prev = -1;
  let i = 0;
  while (i < stream.length) {
    const sym = stream.charCodeAt(i) - A;
    i++;
    let j = i;
    while (j < stream.length && stream.charCodeAt(j) >= 48 && stream.charCodeAt(j) <= 57) j++;
    const count = j > i ? Number(stream.slice(i, j)) : 1;
    i = j;
    if (sym === prev) return null;
    prev = sym;
    total += count;
    if (total > maxTicks) return null;
    runs.push([sym, count]);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const [sym, count] of runs) {
    out.fill(sym, at, at + count);
    at += count;
  }
  return out;
}

/** The number of ticks a canonical stream covers (null when it isn't one). */
export function streamTicks(stream: string): number | null {
  const decoded = decodeInputs(stream);
  return decoded ? decoded.length : null;
}
