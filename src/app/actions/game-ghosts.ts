"use server";

import { requireVerifiedUser } from "@/lib/auth-guards";
import { checkRateLimit } from "@/lib/rate-limit";
import { ghostListSchema, ghostRefSchema, ghostShareSchema } from "@/lib/validations";
import { listSpacesFor, memberOfSpace } from "@/lib/games/matches-data";
import type { MatchSpaceView } from "@/lib/games/matches";
import {
  deleteOwnGhost,
  listGhostsIn,
  listMyGhosts,
  loadGhostForRace,
  saveGhost,
  type GhostRace,
  type GhostView,
  type MyGhostView,
} from "@/lib/games/ghosts-data";
import { checkDealTicket, dealTicketSecret, issueDealTicket } from "@/lib/games/deal-ticket";
import { dealView } from "@/lib/games/deals";
import { difficultyOfPuzzleId } from "@/lib/games/progress";
import { decodeInputs } from "@/lib/games/racing/inputs";
import { RACING_TRACK_FOR_LEVEL, replaySymbols } from "@/lib/games/racing/solo";
import { checkRun } from "@/lib/games/racing/check";
import { getTrack, isTrackKey, type TrackKey } from "@/lib/games/racing/tracks";

// Shared Ghost Racing runs (Games hub Phase 8; model GameGhost; server half src/lib/games/ghosts-data.ts). A member shares
// their run on a track to a Circle or Collab they belong to, or with their connections (CONNECTION: every person with an
// ACCEPTED connection to them at the time of each read, including people connected later); the other members there, or
// those connections, can race it. Asynchronous only: a shared run is a recorded input stream replayed on the racer's own
// device; nothing is live, nothing is networked during a race, and the result of a race (who crossed the line first,
// decided by the two finish times in that one race) is shown only to the racer, on their device: it is never stored,
// sent, totalled, ranked or notified (no notification type exists for it, deliberately: racing someone's run tells them
// nothing).
// Every action re-derives the member from the session first (requireVerifiedUser: never a guest, never an unverified or
// inactive account), validates with Zod, then applies its limiter, and RE-CHECKS MEMBERSHIP every time: to list a space's
// runs, to load one to race (the owner must still be a member too, active and verified, with no block either way; a
// hidden-chat peer stays behind the PIN; ghosts-data.ts) and to share. Connections runs need no membership: listing and
// racing re-check the accepted connection per owner (ghosts-data.ts), and anyone may share with their own connections.
// Sharing is checked like a solo clear: the ticket the run was driven under (a solo deal's, whose level's track must be
// the track shared, or a shared-run race's, "track:<key>", handed out by loadGhostRace) must be this person's, unexpired
// and old enough for this many ticks; then the stream is replayed through the simulation and must finish on its last
// tick; the finish is stored as ticks. One shared run per person, place (a space, or their connections) and track:
// sharing again replaces it. The owner may delete theirs at any time.
// Browsers get GhostView / GhostRace / MyGhostView only, never a User row. Lists never carry a time.

export type GhostError =
  | "invalid"
  | "rate_limited"
  | "unavailable"
  | "not_found"
  | "hidden_locked"
  | "check_failed"
  | "not_finished"
  | "outdated"
  | "assisted";

type Result<T = object> = ({ error: null } & T) | { error: GhostError };

/** The Circles and Collabs this person can share to and race in, and the runs they have shared themselves. */
export async function getGhostSpaces(): Promise<Result<{ spaces: MatchSpaceView[]; mine: MyGhostView[] }>> {
  const user = await requireVerifiedUser();
  if (!(await checkRateLimit("gameGhostRead", user.id))) return { error: "rate_limited" };
  const [spaces, mine] = await Promise.all([listSpacesFor(user.id), listMyGhosts(user.id)]);
  return { error: null, spaces, mine };
}

/**
 * The shared runs in one space this person belongs to, or shared by them and their accepted connections (CONNECTION),
 * optionally one track, newest first: whose and which track only.
 */
export async function listSharedGhosts(input: {
  space: { kind: "CIRCLE" | "COLLAB"; id: string } | { kind: "CONNECTION" };
  track?: TrackKey;
}): Promise<Result<{ ghosts: GhostView[] }>> {
  const user = await requireVerifiedUser();
  const parsed = ghostListSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameGhostRead", user.id))) return { error: "rate_limited" };
  const { space } = parsed.data;
  if (space.kind !== "CONNECTION" && !(await memberOfSpace(user.id, space))) return { error: "unavailable" };
  return { error: null, ghosts: await listGhostsIn(user, space, parsed.data.track) };
}

/**
 * One shared run to race: its stream and finish ticks, and a ticket for a race on its track ("track:<key>"), under which
 * this person's own run can then be shared. Everything is re-checked for this person now (ghosts-data.ts); a run that no
 * longer replays to its stored finish (the simulation changed since it was shared) answers "outdated".
 */
export async function loadGhostRace(input: { ghostId: string }): Promise<Result<{ ghost: GhostRace; dealId: string; ticket: string }>> {
  const user = await requireVerifiedUser();
  const parsed = ghostRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameGhostRead", user.id))) return { error: "rate_limited" };
  const found = await loadGhostForRace(user, parsed.data.ghostId);
  if (found.error) return { error: found.error };
  const symbols = decodeInputs(found.ghost.inputs);
  if (!symbols || replaySymbols(getTrack(found.ghost.trackKey), symbols) !== found.ghost.finishTicks) return { error: "outdated" };
  const dealId = `track:${found.ghost.trackKey}`;
  const ticket = await issueDealTicket(dealTicketSecret(), { userId: user.id, game: "racing", dealId });
  return { error: null, ghost: found.ghost, dealId, ticket };
}

/** The track a ticket's deal id was driven on: a solo deal's level's track, or a shared-run race's "track:<key>". */
function trackOfDeal(dealId: string): TrackKey | null {
  if (dealId.startsWith("track:")) {
    const key = dealId.slice("track:".length);
    return isTrackKey(key) ? key : null;
  }
  const level = difficultyOfPuzzleId(dealId);
  return level && dealView("racing", level, dealId) ? RACING_TRACK_FOR_LEVEL[level] : null;
}

/**
 * Shares this person's finished run on `track` to a Circle or Collab they belong to, or with their connections
 * (replacing their earlier one there on that track). The run must have been driven under a ticket of theirs for that
 * track, old enough for its ticks, and must replay to a finish on its last tick; its finish is stored as ticks.
 */
export async function shareGhost(input: {
  space: { kind: "CIRCLE" | "COLLAB"; id: string } | { kind: "CONNECTION" };
  track: TrackKey;
  inputs: string;
  dealId: string;
  ticket: string;
}): Promise<Result<{ ghostId: string }>> {
  const user = await requireVerifiedUser();
  const parsed = ghostShareSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { space, track, inputs, dealId, ticket } = parsed.data;
  const symbols = decodeInputs(inputs);
  if (!symbols || trackOfDeal(dealId) !== track) return { error: "invalid" };
  if (!(await checkRateLimit("gameGhostShare", user.id))) return { error: "rate_limited" };
  if (space.kind !== "CONNECTION" && !(await memberOfSpace(user.id, space))) return { error: "unavailable" };
  const expected = { userId: user.id, game: "racing" as const, dealId, steps: symbols.length };
  if ((await checkDealTicket(ticket, dealTicketSecret(), expected)) !== "ok") return { error: "check_failed" };
  // One replay (racing/check.ts): an assisted run can't be shared; steering the board's controls can't produce, or that
  // changes too often, is refused like a failed check; then it must finish on its last tick.
  const run = checkRun(getTrack(track), symbols);
  if (run.assisted) return { error: "assisted" };
  if (!run.humanSteering) return { error: "check_failed" };
  if (run.finishTicks === null) return { error: "not_finished" };
  const ghostId = await saveGhost(user.id, space, track, inputs, run.finishTicks);
  return { error: null, ghostId };
}

/** Deletes one of this person's own shared runs. */
export async function deleteGhost(input: { ghostId: string }): Promise<Result> {
  const user = await requireVerifiedUser();
  const parsed = ghostRefSchema.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  if (!(await checkRateLimit("gameGhostManage", user.id))) return { error: "rate_limited" };
  return (await deleteOwnGhost(user.id, parsed.data.ghostId)) ? { error: null } : { error: "not_found" };
}
