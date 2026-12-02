// Merge's colours, pure and client-safe: the board component takes every colour from here, and palette.test.ts checks
// that each tile's number reaches WCAG 4.5:1 on its tile. Every tile shows its number, so colour is never the only
// cue; each number also has its own colour. The board looks the same in light and dark themes (a lit object on the
// page), so one palette covers both. A tile's darker side (the cube's edge) is mixed from its colour in CSS.

export type TileColors = { bg: string; fg: string };

/** Tile colours by number; anything above the last entry uses MERGE_TILE_TOP. */
export const MERGE_TILE_COLORS: ReadonlyArray<readonly [number, TileColors]> = [
  [2, { bg: "#fef3c7", fg: "#78350f" }],
  [4, { bg: "#fde68a", fg: "#78350f" }],
  [8, { bg: "#fdba74", fg: "#7c2d12" }],
  [16, { bg: "#fb923c", fg: "#431407" }],
  [32, { bg: "#f87171", fg: "#450a0a" }],
  [64, { bg: "#dc2626", fg: "#ffffff" }],
  [128, { bg: "#a3e635", fg: "#1a2e05" }],
  [256, { bg: "#34d399", fg: "#022c22" }],
  [512, { bg: "#22d3ee", fg: "#083344" }],
  [1024, { bg: "#2563eb", fg: "#ffffff" }],
  [2048, { bg: "#7c3aed", fg: "#ffffff" }],
];

export const MERGE_TILE_TOP: TileColors = { bg: "#1e1b4b", fg: "#fde68a" };

export const MERGE_COLORS = {
  /** The tray the cells sit in. */
  tray: "#312e81",
  /** An empty cell (a recess in the tray). */
  empty: "#4338ca",
  /** A blocker: a raised stone with a cross-hatch and an X mark, never colour alone. */
  blocker: "#94a3b8",
  blockerMark: "#0f172a",
  /** The direction buttons. */
  button: "#eef2ff",
  buttonText: "#312e81",
} as const;

/** How long a slide takes: the `.merge-tile` transition in globals.css and the delay before a combined or new tile
 *  appears (games-guards.test.ts keeps them equal). */
export const MERGE_SLIDE_MS = 110;

export function tileColors(value: number): TileColors {
  for (const [n, colors] of MERGE_TILE_COLORS) if (n === value) return colors;
  return MERGE_TILE_TOP;
}

/** Every number/tile pair the board can draw. */
export function allTileColors(): TileColors[] {
  return [...MERGE_TILE_COLORS.map(([, c]) => c), MERGE_TILE_TOP];
}
