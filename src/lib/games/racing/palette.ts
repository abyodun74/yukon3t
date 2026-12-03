// Ghost Racing's colours (Games hub Phase 8), pure and client-safe: the 3D scene (racing-three.ts), the view from above
// (racing-flat.ts), the minimap and the overlay text take every colour from here. Original colours and cars only (no real
// team, manufacturer, livery or sponsor). Every car carries its number on the roof and both sides, so cars are told apart
// by number, never by colour alone; palette.test.ts checks each number reaches 4.5:1 on its own body colour, and overlay
// text 4.5:1 on its scrim.

import { contrastRatio } from "@/lib/games/soccer/palette";

export type CarLook = { id: string; number: number; body: string; stripe: string; numberInk: string };

/** The cars a player can drive. `id` names its colour in the dictionary (games.racing.carColors). */
export const RACING_CARS: readonly CarLook[] = [
  { id: "coral", number: 7, body: "#d9472b", stripe: "#ffffff", numberInk: "#ffffff" },
  { id: "teal", number: 12, body: "#0f766e", stripe: "#fde68a", numberInk: "#ffffff" },
  { id: "gold", number: 23, body: "#f2b705", stripe: "#1f2937", numberInk: "#111827" },
  { id: "violet", number: 31, body: "#6d28d9", stripe: "#c4b5fd", numberInk: "#ffffff" },
  { id: "lime", number: 44, body: "#84cc16", stripe: "#14532d", numberInk: "#0b2010" },
  { id: "sky", number: 58, body: "#0369a1", stripe: "#e0f2fe", numberInk: "#ffffff" },
];

/** The ghost car: a pale see-through car with its own number (the computer's is 0; a member's run shows the number of the car they drove). */
export const GHOST_LOOK: CarLook = { id: "ghost", number: 0, body: "#e5f0ff", stripe: "#7aa7ff", numberInk: "#0b1d33" };
/** How see-through the ghost is (0 = invisible, 1 = solid). */
export const GHOST_OPACITY = 0.42;

export function carById(id: string): CarLook | null {
  return RACING_CARS.find((c) => c.id === id) ?? null;
}

export const RACING_COLORS = {
  skyTop: "#5b9bd5",
  skyBottom: "#cfe6f7",
  grass: "#3f8f3a",
  grassDark: "#37802f",
  road: "#3d4148",
  roadLine: "#f5f5f0",
  kerbRed: "#d42a2a",
  kerbWhite: "#f4f4f4",
  barrier: "#c9ced6",
  barrierStripe: "#1d4ed8",
  trunk: "#6b4a2b",
  leaves: ["#2f6b2a", "#3a7d33", "#285c25"],
  stand: "#7c8794",
  standRoof: "#e5e7eb",
  crowd: ["#e11d48", "#f59e0b", "#3b82f6", "#10b981", "#f4f4f5", "#a855f7"],
  finish: "#ffffff",
  checker: "#111111",
  /** Overlay text (laps, 3-2-1-GO, the finish) and its scrim. */
  overlayText: "#ffffff",
  overlayScrim: "#0b1220",
  minimapTrack: "#e5e7eb",
  minimapGhost: "#93c5fd",
} as const;

/** The finish celebration's length on the stage (cosmetic; the race is already decided). */
export const RACING_CELEBRATION_MS = 2400;

export { contrastRatio };
