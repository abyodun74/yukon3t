/**
 * Where a person goes when they leave or end a live room (owner rule 2026-12-07, "Back, step by step" in CLAUDE.md).
 * The room used to `router.push("/home")`, leaving [home, live, home]. Now the room is shown the way every finishing
 * page is (finishFormAt, finish-navigation.ts): when the entry behind it is the target the room steps BACK onto it,
 * otherwise the room's entry is REPLACED, so Back never returns to a finished room and never shows a page twice.
 *
 * Target = the in-app page the room was opened from (nav-depth.ts `__ykPrev`) while there is one behind it, else /home.
 * Never another live room (leaving one room must not land in the previous, possibly ended, room) and never a
 * sign-in/onboarding style flow page. Pure, client-safe; the browser half is leaveLiveRoom.
 *
 * Call this only AFTER the call/live teardown (leave/end action, media, session state) has run: it changes navigation
 * and nothing else.
 */
import { isFlowPath, normalizePath } from "@/lib/back-navigation";
import { finishFormAt } from "@/lib/finish-navigation";
import { currentNavDepth, previousNavPath } from "@/lib/nav-depth";

export const LIVE_LEAVE_FALLBACK = "/home";

export function liveLeaveTarget(inAppDepth: number, previousPath: string | null): string {
  if (inAppDepth <= 0 || !previousPath) return LIVE_LEAVE_FALLBACK;
  if (!previousPath.startsWith("/") || previousPath.startsWith("//") || previousPath.includes("\\")) return LIVE_LEAVE_FALLBACK;
  const bare = normalizePath(previousPath);
  if (bare === "/live" || bare.startsWith("/live/")) return LIVE_LEAVE_FALLBACK;
  if (isFlowPath(previousPath)) return LIVE_LEAVE_FALLBACK;
  return previousPath;
}

type LeaveRouter = Parameters<typeof finishFormAt>[0];

/** Shows the page the live room was opened from (or Home): a step back onto it, else a replace of the room. */
export function leaveLiveRoom(router: LeaveRouter, win: Window = window): void {
  const target = liveLeaveTarget(currentNavDepth(win.history), previousNavPath(win.history));
  // exactQuery: a page like /circles/x?channel=a is not /circles/x; only the very page it was opened from is stepped onto.
  finishFormAt(router, target, win, { exactQuery: true });
}
