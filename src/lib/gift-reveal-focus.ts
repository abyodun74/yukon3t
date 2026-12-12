import { focusWrapIndex } from "@/lib/birthday-moment";

/**
 * The Tab trap's target inside the gift reveal. `visible[i]` says whether the i-th focusable can be reached (false for
 * anything in the hidden text column of the art-only view). Returns the index (into the full list) to focus when Tab
 * would leave the first or last reachable control, or null to let the browser move focus normally.
 */
export function revealFocusTarget(visible: boolean[], activeIndex: number, shift: boolean): number | null {
  const reachable = visible.flatMap((v, i) => (v ? [i] : []));
  const to = focusWrapIndex(reachable.indexOf(activeIndex), reachable.length, shift);
  return to === null ? null : reachable[to];
}
