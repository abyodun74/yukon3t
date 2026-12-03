import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getBlockedEitherWayIds } from "@/lib/blocks";
import { isAccountVerified } from "@/lib/account-verification";
import { isDemoContactRefused } from "@/lib/app-review-demo";
import { collabHiddenFromViewer } from "@/lib/collab-visibility-server";
import { lockedPeerIds, memberOfSpace, pairPlayable, type MatchSpace } from "@/lib/games/matches-data";
import { isTrackKey, type TrackKey } from "@/lib/games/racing/tracks";

// Server half of shared Ghost Racing runs (Games hub Phase 8; actions src/app/actions/game-ghosts.ts; model GameGhost).
// Server-only: only actions/game-ghosts.ts and actions/profile.ts (the data export) import it (racing-guards.test.ts
// checks). Every query uses an exact select, never a User row: an owner is an id, a display name and a username.
// Who sees a shared run (re-checked on EVERY read, list or race, never cached): a current member of its Circle or Collab
// (memberOfSpace: a Circle membership; a Collab participant whose Collab isn't hidden from them by a block with its
// author), whose owner is ALSO still a member there, ACTIVE, verified, not a guest preview and on the same side of the App
// Review demo line, with no block either way between the two (hidden both ways), and not a hidden-chat peer of the viewer
// while their PIN unlock isn't live (the GameMatch rule). The owner always sees their own (in any space they still
// belong to), and their own list shows every run they shared, even in a space they left, so they can delete it.
// Lists never carry a time: a run's finish ticks reach a browser only with the run itself, to race it.

const OWNER_SELECT = {
  id: true,
  name: true,
  username: true,
  status: true,
  isGuestPreview: true,
  isAppReviewDemo: true,
  emailVerified: true,
  phoneVerifiedAt: true,
} as const satisfies Prisma.UserSelect;

const GHOST_SELECT = {
  id: true,
  userId: true,
  spaceKind: true,
  circleId: true,
  collabId: true,
  trackKey: true,
  updatedAt: true,
  user: { select: OWNER_SELECT },
} as const satisfies Prisma.GameGhostSelect;

type GhostRow = Prisma.GameGhostGetPayload<{ select: typeof GHOST_SELECT }>;

export type GhostPerson = { id: string; name: string | null; username: string | null };

/** A shared run as a list shows it: whose, which track, when shared. Never its time or inputs. */
export type GhostView = { id: string; trackKey: TrackKey; owner: GhostPerson; mine: boolean; sharedAt: string };

/** A shared run to race: its stream and finish ticks too. */
export type GhostRace = GhostView & { inputs: string; finishTicks: number };

/** One of this person's own shared runs, with where it was shared. */
export type MyGhostView = { id: string; trackKey: TrackKey; space: { kind: "CIRCLE" | "COLLAB"; id: string; name: string }; sharedAt: string };

/** The unique space key the table is keyed on ("circle:<id>" / "collab:<id>"; CHECKed in the migration). */
export function spaceKeyOf(space: MatchSpace): string {
  return space.kind === "CIRCLE" ? `circle:${space.id}` : `collab:${space.id}`;
}

function spaceOf(row: Pick<GhostRow, "spaceKind" | "circleId" | "collabId">): MatchSpace | null {
  if (row.spaceKind === "CIRCLE" && row.circleId) return { kind: "CIRCLE", id: row.circleId };
  if (row.spaceKind === "COLLAB" && row.collabId) return { kind: "COLLAB", id: row.collabId };
  return null;
}

function viewOf(row: GhostRow, viewerId: string): GhostView | null {
  if (!isTrackKey(row.trackKey)) return null;
  return {
    id: row.id,
    trackKey: row.trackKey,
    owner: { id: row.user.id, name: row.user.name, username: row.user.username },
    mine: row.userId === viewerId,
    sharedAt: row.updatedAt.toISOString(),
  };
}

function ownerUsable(owner: GhostRow["user"], viewer: { isAppReviewDemo: boolean }): boolean {
  return owner.status === "ACTIVE" && !owner.isGuestPreview && isAccountVerified(owner) && !isDemoContactRefused(viewer, owner);
}

/** The ids among `ownerIds` who are still members of `space` (a Collab: not hidden from them by a block with its author). */
async function membersAmong(space: MatchSpace, ownerIds: string[]): Promise<Set<string>> {
  if (ownerIds.length === 0) return new Set();
  if (space.kind === "CIRCLE") {
    const rows = await prisma.circleMembership.findMany({
      where: { circleId: space.id, userId: { in: ownerIds } },
      select: { userId: true },
    });
    return new Set(rows.map((r) => r.userId));
  }
  const [rows, collab] = await Promise.all([
    prisma.collabParticipant.findMany({ where: { collabId: space.id, userId: { in: ownerIds } }, select: { userId: true } }),
    prisma.collabBoardPost.findUnique({ where: { id: space.id }, select: { authorId: true } }),
  ]);
  if (!collab) return new Set();
  // The same decision as every other collab read (collabHiddenFromViewer), for each owner: a block with its author hides it.
  const hidden = await Promise.all(rows.map((r) => collabHiddenFromViewer(collab, r.userId)));
  return new Set(rows.filter((_, i) => !hidden[i]).map((r) => r.userId));
}

/**
 * The shared runs in a space the viewer belongs to (the caller has checked that), newest first, at most `take`:
 * their own, and those of owners they may see (see the header). Optionally one track only.
 */
export async function listGhostsIn(
  viewer: { id: string; isAppReviewDemo: boolean },
  space: MatchSpace,
  trackKey?: TrackKey,
  take = 100,
): Promise<GhostView[]> {
  const rows = await prisma.gameGhost.findMany({
    where: { spaceKey: spaceKeyOf(space), ...(trackKey ? { trackKey } : {}) },
    orderBy: { updatedAt: "desc" },
    take,
    select: GHOST_SELECT,
  });
  const [blocked, locked, members] = await Promise.all([
    getBlockedEitherWayIds(viewer.id),
    lockedPeerIds(viewer.id),
    membersAmong(space, [...new Set(rows.map((r) => r.userId))]),
  ]);
  const out: GhostView[] = [];
  for (const row of rows) {
    const own = row.userId === viewer.id;
    if (!own && (blocked.has(row.userId) || locked.has(row.userId) || !members.has(row.userId) || !ownerUsable(row.user, viewer))) continue;
    const view = viewOf(row, viewer.id);
    if (view) out.push(view);
  }
  return out;
}

export type GhostLoad = { error: "not_found" | "unavailable" | "hidden_locked" } | { error: null; ghost: GhostRace };

/** One shared run to race, re-checking everything (see the header) for this viewer now. */
export async function loadGhostForRace(viewer: { id: string; isAppReviewDemo: boolean }, ghostId: string): Promise<GhostLoad> {
  const row = await prisma.gameGhost.findUnique({
    where: { id: ghostId },
    select: { ...GHOST_SELECT, inputs: true, finishTicks: true },
  });
  if (!row) return { error: "not_found" };
  const space = spaceOf(row);
  if (!space) return { error: "not_found" };
  if (row.userId === viewer.id) {
    if (!(await memberOfSpace(viewer.id, space))) return { error: "unavailable" };
  } else {
    // pairPlayable: both still members, the owner's account usable, no block either way: one generic answer.
    if (!(await pairPlayable(viewer, row.userId, space))) return { error: "not_found" };
    if ((await lockedPeerIds(viewer.id)).has(row.userId)) return { error: "hidden_locked" };
  }
  const view = viewOf(row, viewer.id);
  if (!view) return { error: "not_found" };
  return { error: null, ghost: { ...view, inputs: row.inputs, finishTicks: row.finishTicks } };
}

/** Shares (or replaces) this person's run on a track in a space: one per person, space and track. */
export async function saveGhost(userId: string, space: MatchSpace, trackKey: TrackKey, inputs: string, finishTicks: number): Promise<string> {
  const spaceKey = spaceKeyOf(space);
  const row = await prisma.gameGhost.upsert({
    where: { userId_spaceKey_trackKey: { userId, spaceKey, trackKey } },
    create: {
      userId,
      spaceKind: space.kind,
      circleId: space.kind === "CIRCLE" ? space.id : null,
      collabId: space.kind === "COLLAB" ? space.id : null,
      spaceKey,
      trackKey,
      inputs,
      finishTicks,
    },
    update: { inputs, finishTicks },
    select: { id: true },
  });
  return row.id;
}

/** Deletes one of this person's own shared runs (someone else's id deletes nothing). */
export async function deleteOwnGhost(userId: string, ghostId: string): Promise<boolean> {
  const result = await prisma.gameGhost.deleteMany({ where: { id: ghostId, userId } });
  return result.count > 0;
}

/** Every run this person has shared, wherever (also spaces they have left), newest first. */
export async function listMyGhosts(userId: string): Promise<MyGhostView[]> {
  const rows = await prisma.gameGhost.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 200,
    select: {
      id: true,
      trackKey: true,
      spaceKind: true,
      circleId: true,
      collabId: true,
      updatedAt: true,
      circle: { select: { name: true } },
      collab: { select: { title: true } },
    },
  });
  const out: MyGhostView[] = [];
  for (const r of rows) {
    if (!isTrackKey(r.trackKey)) continue;
    const space =
      r.spaceKind === "CIRCLE" && r.circleId && r.circle
        ? { kind: "CIRCLE" as const, id: r.circleId, name: r.circle.name }
        : r.spaceKind === "COLLAB" && r.collabId && r.collab
          ? { kind: "COLLAB" as const, id: r.collabId, name: r.collab.title }
          : null;
    if (space) out.push({ id: r.id, trackKey: r.trackKey, space, sharedAt: r.updatedAt.toISOString() });
  }
  return out;
}

/**
 * The "Ghost Racing shared runs" part of "Export my data": this person's own shared runs (track, where: the space's kind
 * and id, the run's finish in ticks and its input stream, when). Nobody else's runs, and no other person is named.
 */
export async function loadGhostExport(userId: string) {
  const rows = await prisma.gameGhost.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    take: 500,
    select: { trackKey: true, spaceKind: true, circleId: true, collabId: true, finishTicks: true, inputs: true, createdAt: true, updatedAt: true },
  });
  return rows.map((r) => ({
    track: r.trackKey,
    space: r.spaceKind === "CIRCLE" ? { kind: "circle", id: r.circleId } : { kind: "collab", id: r.collabId },
    finishTicks: r.finishTicks,
    ticksPerSecond: 60,
    inputs: r.inputs,
    sharedAt: r.createdAt,
    lastReplacedAt: r.updatedAt,
  }));
}
