// Memory Pairs' pictures, pure and client-safe: their keys (the dictionary names each one in every language,
// `games.memory.icons.<key>`) and colours. The drawings themselves are original inline SVG in
// src/components/games/memory-icons.tsx, drawn for this game (no external art, font or library). Every picture has its
// own shape, so two cards are never told apart by colour alone; colour is a second cue. palette.test.ts checks the
// outline reaches 4.5:1 and every fill 3:1 (WCAG non-text contrast) against the card face.

export const MEMORY_ICON_KEYS = [
  "sun",
  "moon",
  "star",
  "heart",
  "leaf",
  "fish",
  "drop",
  "flower",
  "tree",
  "mushroom",
  "house",
  "key",
  "bell",
  "umbrella",
  "anchor",
  "cloud",
  "bolt",
  "apple",
  "mug",
  "note",
  "crown",
  "snowflake",
  "boat",
  "gem",
] as const;

export type MemoryIconKey = (typeof MEMORY_ICON_KEYS)[number];

export function isMemoryIconKey(value: unknown): value is MemoryIconKey {
  return typeof value === "string" && (MEMORY_ICON_KEYS as readonly string[]).includes(value);
}

/** Each picture's main colour. */
export const MEMORY_ICON_COLORS: Readonly<Record<MemoryIconKey, string>> = {
  sun: "#ea580c",
  moon: "#4338ca",
  star: "#a16207",
  heart: "#dc2626",
  leaf: "#16a34a",
  fish: "#0891b2",
  drop: "#2563eb",
  flower: "#db2777",
  tree: "#15803d",
  mushroom: "#b91c1c",
  house: "#9333ea",
  key: "#b45309",
  bell: "#c2410c",
  umbrella: "#7c3aed",
  anchor: "#1d4ed8",
  cloud: "#0284c7",
  bolt: "#d97706",
  apple: "#e11d48",
  mug: "#92400e",
  note: "#c026d3",
  crown: "#a16207",
  snowflake: "#0e7490",
  boat: "#0f766e",
  gem: "#0d9488",
};

/** Card colours: the face the picture sits on, the outline every picture is drawn with, and the light details. */
export const MEMORY_CARD_COLORS = {
  face: "#fffdf5",
  /** Every picture's outline (and small dark details such as an eye). */
  ink: "#1e1b4b",
  /** Light details inside a picture (a flower's middle, a mushroom's stem): drawn over the main colour, outlined in ink. */
  light: "#fde68a",
  /** The face of a matched card. */
  matchedFace: "#ecfdf5",
  /** The matched card's tick badge and its ring. */
  matchedMark: "#047857",
  /** The card back: a two-colour gradient with a pattern, no text. */
  backTop: "#4f46e5",
  backBottom: "#7c3aed",
  /** The focus ring around a card: an ink ring next to the card (shows on its light face) inside this bright ring
   *  (shows on the card back and the board's tray). */
  ring: "#fde047",
} as const;
