// Seeded randomness for the Games hub, pure and client-safe: the same seed always gives the same numbers, on the
// server and in every browser. Sudoku's generator (offline, sudoku/generator.ts), Memory Pairs' card layout and
// Merge's tile spawns all use it, so a game's server can replay what a browser played from the seed alone.
// mulberry32: a small, fast 32-bit generator. Its whole state is one unsigned 32-bit number, which is what lets Merge
// keep the state with the board (an undo restores it) and replay it exactly. Tests: seeded.test.ts.

/** One step of mulberry32: the number in [0, 1) for `state`, and the state after it. */
export function nextRandom(state: number): { value: number; state: number } {
  const a = (state + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { value: ((t ^ (t >>> 14)) >>> 0) / 4294967296, state: a };
}

/** mulberry32 as a function: returns numbers in [0, 1), the same sequence for the same seed. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    const step = nextRandom(state);
    state = step.state;
    return step.value;
  };
}

/** A shuffled copy (Fisher-Yates); the input is not touched. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** FNV-1a: a stable unsigned 32-bit hash of a string (a deal's name -> its seed). */
export function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
