import { beforeEach, describe, expect, it, vi } from "vitest";

// Shared Games hub matches (actions/game-matches.ts) against an in-memory database: invites only between members of the
// same Circle or Collab (non-members, blocked pairs, inactive or unverified accounts and oneself refused), one open
// match per pair, the invitee moves first and turns alternate, every move checked with the board's rules and written
// under the move count the board showed (a double tap or stale board gets "stale"), a finished game takes no more
// moves, a player who left the space mid-game ends it with no result, expired invites, resign, rate limits, bell rows
// and pushes (pushed only to a player who isn't looking; one unread row per match), hidden-chat peers, and nothing
// ever touches solo progress (GameProgress isn't in the fake database at all).

const A = "cplayeraaaa1"; // inviter
const B = "cplayerbbbb1"; // invitee
const C = "cplayercccc1"; // a stranger to the Circle
const CIRCLE = "ccircle00001";
const COLLAB = "ccollab00001";

type Row = Record<string, unknown> & { id: string };
let matches: Row[];
let notifications: Row[];
let circleMembers: Set<string>;
let collabMembers: Set<string>;
let users: Record<string, { status: string; isGuestPreview: boolean; isAppReviewDemo: boolean; emailVerified: Date | null; phoneVerifiedAt: Date | null; name: string; username: string; gameNotifications: boolean }>;
let blocks: Set<string>;
let hiddenPeers: Record<string, string[]>;
let unlocked: Set<string>;
let me: string;
let idSeq = 0;
const rateLimit = vi.fn<(name: string, key: string) => Promise<boolean>>();
const pushActivity = vi.fn();
const hiddenPushes = vi.fn();
const published = vi.fn();

function matchesWhere(r: Row, where: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(where)) {
    if (key === "OR") {
      if (!(value as Record<string, unknown>[]).some((w) => matchesWhere(r, w))) return false;
    } else if (value && typeof value === "object" && !(value instanceof Date)) {
      const cond = value as Record<string, unknown>;
      const v = r[key] as never;
      if ("in" in cond && !(cond.in as unknown[]).includes(v)) return false;
      if ("notIn" in cond && (cond.notIn as unknown[]).includes(v)) return false;
      if ("lte" in cond && !(v !== null && (v as Date).getTime() <= (cond.lte as Date).getTime())) return false;
    } else if (r[key] !== value) return false;
  }
  return true;
}

const person = (id: string) => ({ id, name: users[id]?.name ?? null, username: users[id]?.username ?? null });
const withPeople = (r: Row) => ({
  ...r,
  inviter: person(r.inviterId as string),
  invitee: person(r.inviteeId as string),
  circle: r.circleId ? { id: r.circleId, name: "Runners" } : null,
  collab: r.collabId ? { id: r.collabId, title: "Garden plan", authorId: A } : null,
});

vi.mock("@/lib/auth-guards", () => ({
  requireVerifiedUser: async () => ({ id: me, name: users[me].name, isAppReviewDemo: false }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, key: string) => rateLimit(name, key) }));
vi.mock("@/lib/blocks", () => ({
  isBlockedEitherWay: async (a: string, b: string) => blocks.has(`${a}|${b}`) || blocks.has(`${b}|${a}`),
  getBlockedEitherWayIds: async (a: string) => {
    const out = new Set<string>();
    for (const pair of blocks) {
      const [x, y] = pair.split("|");
      if (x === a) out.add(y);
      if (y === a) out.add(x);
    }
    return out;
  },
}));
vi.mock("@/lib/hidden-chats", () => ({
  getHiddenPeerIds: async (id: string) => hiddenPeers[id] ?? [],
  getHiddenState: async (id: string) => ({ conversationIds: [], peerIds: hiddenPeers[id] ?? [] }),
  isHiddenUnlocked: async (id: string) => unlocked.has(id),
}));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: (...args: unknown[]) => pushActivity(...args) }));
vi.mock("@/lib/push", () => ({ sendPushToUser: (...args: unknown[]) => hiddenPushes("web", ...args) }));
vi.mock("@/lib/fcm", () => ({ sendFcmActivityToUser: (...args: unknown[]) => hiddenPushes("fcm", ...args) }));
vi.mock("@/lib/realtime-server", () => ({
  notifyBadgeChange: async () => {},
  publishEvents: async (events: unknown) => published(events),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    gameMatch: {
      findUnique: async ({ where }: { where: { id?: string; openPairKey?: string } }) => {
        const r = matches.find((m) => (where.id ? m.id === where.id : m.openPairKey === where.openPairKey));
        return r ? withPeople(r) : null;
      },
      findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) =>
        matches.filter((m) => matchesWhere(m, where)).slice(0, take ?? 1000).map(withPeople),
      count: async ({ where }: { where: Record<string, unknown> }) => matches.filter((m) => matchesWhere(m, where)).length,
      create: async ({ data }: { data: Row }) => {
        // The two unique indexes: openPairKey, and (seriesId, seriesGame) where both are set (NULLs never collide).
        const seriesTaken =
          data.seriesId != null && data.seriesGame != null && matches.some((m) => m.seriesId === data.seriesId && m.seriesGame === data.seriesGame);
        if ((data.openPairKey && matches.some((m) => m.openPairKey === data.openPairKey)) || seriesTaken) {
          const { Prisma } = await import("@/generated/prisma/client");
          throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
        }
        const now = new Date();
        const r: Row = {
          // Every two-player match is isGroup false (the column's default; Word Tiles group games are tested in
          // game-group-matches.test.ts).
          isGroup: false,
          // The nullable columns a create doesn't write stay NULL, as in the table.
          firstMoverId: null,
          level: null,
          rematchOfId: null,
          seriesGame: null,
          seriesId: null,
          status: "INVITED",
          moves: "",
          moveCount: 0,
          winnerId: null,
          endReason: null,
          lastMoveAt: null,
          inviterSeenAt: null,
          inviteeSeenAt: null,
          respondedAt: null,
          finishedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
          id: `cmatch${String(++idSeq).padStart(6, "0")}`,
        };
        matches.push(r);
        return { id: r.id };
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = matches.filter((m) => matchesWhere(m, where));
        for (const m of hit) Object.assign(m, data, { updatedAt: new Date() });
        return { count: hit.length };
      },
    },
    circleMembership: {
      findUnique: async ({ where }: { where: { userId_circleId: { userId: string; circleId: string } } }) =>
        where.userId_circleId.circleId === CIRCLE && circleMembers.has(where.userId_circleId.userId) ? { circle: { name: "Runners" } } : null,
      findMany: async ({ where }: { where: { user?: { id?: { notIn: string[] } } } }) =>
        [...circleMembers]
          .filter((id) => !(where.user?.id?.notIn ?? []).includes(id))
          .map((id) => ({ circle: { id: CIRCLE, name: "Runners" }, user: person(id) })),
    },
    collabParticipant: {
      findUnique: async ({ where }: { where: { userId_collabId: { userId: string; collabId: string } } }) =>
        where.userId_collabId.collabId === COLLAB && collabMembers.has(where.userId_collabId.userId)
          ? { collab: { title: "Garden plan", authorId: A } }
          : null,
      findMany: async () => [],
    },
    collabBoardPost: { findUnique: async () => ({ authorId: A }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => users[where.id] ?? null },
    notification: {
      create: async ({ data }: { data: Row }) => {
        const r = { ...data, id: `cnotif${++idSeq}`, readAt: null, createdAt: new Date() } as Row;
        notifications.push(r);
        return { id: r.id };
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) => notifications.find((n) => matchesWhere(n, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => notifications.filter((n) => matchesWhere(n, where)),
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(notifications.find((n) => n.id === where.id)!, data);
      },
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = notifications.filter((n) => matchesWhere(n, where));
        for (const n of hit) Object.assign(n, data);
        return { count: hit.length };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const before = notifications.length;
        notifications = notifications.filter((n) => !matchesWhere(n, where));
        return { count: before - notifications.length };
      },
    },
  },
}));

const actions = await import("@/app/actions/game-matches");
const { inviteToMatch, respondToMatchInvite, playMatchMove, resignMatch, cancelMatchInvite, getGameMatch, getGameMatches, searchMatchOpponents } = actions;

const verified = (name: string) => ({
  status: "ACTIVE",
  isGuestPreview: false,
  isAppReviewDemo: false,
  emailVerified: new Date("2026-01-01"),
  phoneVerifiedAt: null,
  name,
  username: name.toLowerCase(),
  // Settings -> Notifications -> Game notifications: on unless a test turns it off (the column defaults to true).
  gameNotifications: true,
});

beforeEach(() => {
  matches = [];
  notifications = [];
  circleMembers = new Set([A, B]);
  collabMembers = new Set([A, B]);
  users = { [A]: verified("Amara"), [B]: verified("Bola"), [C]: verified("Chidi") };
  blocks = new Set();
  hiddenPeers = {};
  unlocked = new Set();
  me = A;
  rateLimit.mockReset().mockResolvedValue(true);
  pushActivity.mockReset();
  hiddenPushes.mockReset();
  published.mockReset();
});

async function invited(space: { kind: "CIRCLE" | "COLLAB"; id: string } = { kind: "CIRCLE", id: CIRCLE }) {
  me = A;
  const res = await inviteToMatch({ game: "fourInARow", space, inviteeId: B });
  if (res.error) throw new Error(res.error);
  return res.matchId;
}

async function started() {
  const id = await invited();
  me = B;
  const res = await respondToMatchInvite({ matchId: id, accept: true });
  if (res.error) throw new Error(res.error);
  return id;
}

async function move(as: string, matchId: string, column: number) {
  me = as;
  const m = matches.find((r) => r.id === matchId)!;
  return playMatchMove({ matchId, column, expectedMoveCount: m.moveCount as number });
}

describe("inviting", () => {
  it("invites a member of a shared Circle or Collab, with a bell row and a push to the invitee", async () => {
    const id = await invited();
    expect(matches[0]).toMatchObject({ id, status: "INVITED", inviterId: A, inviteeId: B, spaceKind: "CIRCLE", circleId: CIRCLE });
    expect(notifications).toEqual([expect.objectContaining({ recipientId: B, actorId: A, type: "GAME_MATCH_INVITE", gameMatchId: id })]);
    expect(pushActivity).toHaveBeenCalledWith(B, "GAME_MATCH_INVITE", "Amara", `/games?match=${id}`);
    expect(published).toHaveBeenCalled();
    // A Collab works the same way.
    matches = [];
    const collab = await invited({ kind: "COLLAB", id: COLLAB });
    expect(matches.find((m) => m.id === collab)).toMatchObject({ spaceKind: "COLLAB", collabId: COLLAB, circleId: null });
  });

  it("refuses non-members, blocked pairs, inactive, unverified or guest accounts, and oneself, all alike", async () => {
    const tryInvite = (inviteeId: string, space = { kind: "CIRCLE" as const, id: CIRCLE }) =>
      inviteToMatch({ game: "fourInARow", space, inviteeId });
    expect(await tryInvite(C)).toEqual({ error: "unavailable" });
    circleMembers.delete(A);
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    circleMembers.add(A);
    blocks.add(`${B}|${A}`);
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    blocks.clear();
    users[B].status = "SUSPENDED";
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), emailVerified: null };
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), isGuestPreview: true };
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    expect(await tryInvite(A)).toEqual({ error: "self" });
    expect(matches).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
  });

  it("keeps a pair to one open match (already_open, with its id)", async () => {
    const id = await invited();
    me = B;
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: A })).toEqual({
      error: "already_open",
      matchId: id,
    });
  });

  it("is rate limited per inviter and per pair, before anything is written", async () => {
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite");
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toEqual({ error: "rate_limited" });
    rateLimit.mockImplementation(async (name, key) => !(name === "gameMatchInvitePair" && key === `${A}:${B}`));
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toEqual({ error: "rate_limited" });
    expect(matches).toHaveLength(0);
  });

  it("validates input with Zod", async () => {
    expect(await inviteToMatch({ game: "kakuro" as never, space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toEqual({ error: "invalid" });
    expect(await playMatchMove({ matchId: "x", column: 9, expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    // A move is a column or a UCI move, never both, never neither, never a malformed one.
    expect(await playMatchMove({ matchId: "cmatch000001", expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    expect(await playMatchMove({ matchId: "cmatch000001", column: 3, move: "e2e4", expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    expect(await playMatchMove({ matchId: "cmatch000001", move: "e2e9", expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    expect(await getGameMatches({ game: "kakuro" as never })).toEqual({ error: "invalid" });
  });

  it("keeps a hidden-chat peer out of the picker and behind the PIN; their invite reaches the invitee as a neutral push", async () => {
    hiddenPeers[A] = [B];
    circleMembers.add(C);
    const people = await searchMatchOpponents({ space: { kind: "CIRCLE", id: CIRCLE } });
    expect(people).toEqual({ error: null, people: [{ id: C, name: "Chidi", username: "chidi" }] });
    // Not a member of the space: nobody is listed.
    me = C;
    circleMembers.delete(C);
    expect(await searchMatchOpponents({ space: { kind: "CIRCLE", id: CIRCLE } })).toEqual({ error: "unavailable" });
    me = A;
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toEqual({ error: "hidden_locked" });
    unlocked.add(A);
    hiddenPeers = { [B]: [A] };
    const id = await invited();
    expect(notifications).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).toHaveBeenCalledTimes(2);
    me = B;
    expect(await getGameMatch({ matchId: id })).toEqual({ error: "hidden_locked" });
  });
});

describe("answering", () => {
  it("lets only the invitee answer, and starts the game on accept", async () => {
    const id = await invited();
    me = A;
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toEqual({ error: "not_found" });
    me = C;
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toEqual({ error: "not_found" });
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    expect(res).toMatchObject({ error: null, match: { status: "ACTIVE", you: 1, turn: "you" } });
    expect(notifications[0].readAt).not.toBeNull();
  });

  it("declines, and lets the inviter take back an unanswered invite (its bell row goes)", async () => {
    const id = await invited();
    me = B;
    expect(await respondToMatchInvite({ matchId: id, accept: false })).toMatchObject({ error: null, match: { status: "DECLINED" } });
    expect(matches[0].openPairKey).toBeNull();
    const again = await invited();
    expect(await cancelMatchInvite({ matchId: again })).toEqual({ error: null });
    expect(matches.find((m) => m.id === again)).toMatchObject({ status: "CANCELLED", openPairKey: null });
    expect(notifications.filter((n) => n.gameMatchId === again)).toHaveLength(0);
  });

  it("expires an invite left unanswered", async () => {
    const id = await invited();
    matches[0].inviteExpiresAt = new Date(Date.now() - 1);
    me = B;
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toEqual({ error: "expired" });
    expect(matches[0]).toMatchObject({ status: "EXPIRED", openPairKey: null });
    expect(notifications).toHaveLength(0);
  });

  it("won't start a game the two can no longer play (someone left the Circle)", async () => {
    const id = await invited();
    circleMembers.delete(A);
    me = B;
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toEqual({ error: "unavailable" });
    expect(matches[0]).toMatchObject({ status: "CANCELLED", openPairKey: null });
  });
});

describe("moves", () => {
  it("takes turns, invitee first; refuses the wrong player and strangers", async () => {
    const id = await started();
    expect(await move(A, id, 3)).toEqual({ error: "not_your_turn" });
    expect(await move(B, id, 3)).toMatchObject({ error: null, match: { moves: "3", turn: "them" } });
    expect(await move(B, id, 3)).toEqual({ error: "not_your_turn" });
    expect(await move(A, id, 3)).toMatchObject({ error: null, match: { moves: "33", turn: "them" } });
    me = C;
    expect(await playMatchMove({ matchId: id, column: 0, expectedMoveCount: 2 })).toEqual({ error: "not_found" });
    expect(await getGameMatch({ matchId: id })).toEqual({ error: "not_found" });
  });

  it("writes the invitee as the first mover on a new invite, and plays a row made before the column (null) the same way", async () => {
    const id = await started();
    expect(matches[0]).toMatchObject({ firstMoverId: B, level: null, rematchOfId: null, seriesGame: null, seriesId: null });
    matches[0].firstMoverId = null;
    me = A;
    expect(await getGameMatch({ matchId: id })).toMatchObject({ error: null, match: { you: 2, youInvited: true, turn: "them" } });
    expect(await move(A, id, 3)).toEqual({ error: "not_your_turn" });
    expect(await move(B, id, 3)).toMatchObject({ error: null, match: { you: 1, moves: "3", turn: "them" } });
    expect(await move(A, id, 4)).toMatchObject({ error: null, match: { you: 2, moves: "34", turn: "them" } });
    expect(matches[0].firstMoverId).toBeNull();
  });

  it("lets an inviter set as the first mover play first, with the turn notice going to the invitee", async () => {
    const id = await started();
    matches[0].firstMoverId = A;
    me = A;
    expect(await getGameMatch({ matchId: id })).toMatchObject({ error: null, match: { you: 1, youInvited: true, turn: "you" } });
    expect(await move(B, id, 3)).toEqual({ error: "not_your_turn" });
    pushActivity.mockReset();
    expect(await move(A, id, 3)).toMatchObject({ error: null, match: { you: 1, moves: "3", turn: "them" } });
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN")).toEqual([expect.objectContaining({ recipientId: B, actorId: A })]);
    expect(await move(A, id, 3)).toEqual({ error: "not_your_turn" });
    expect(await move(B, id, 4)).toMatchObject({ error: null, match: { you: 2, youInvited: false, moves: "34", turn: "them" } });
  });

  it("answers a double tap or a stale board with 'stale', writing the move once", async () => {
    const id = await started();
    me = B;
    const [first, second] = await Promise.all([
      playMatchMove({ matchId: id, column: 3, expectedMoveCount: 0 }),
      playMatchMove({ matchId: id, column: 3, expectedMoveCount: 0 }),
    ]);
    expect([first.error, second.error].sort()).toEqual([null, "stale"].sort());
    expect(matches[0]).toMatchObject({ moves: "3", moveCount: 1 });
    me = A;
    expect(await playMatchMove({ matchId: id, column: 2, expectedMoveCount: 0 })).toEqual({ error: "stale" });
  });

  it("refuses a full column", async () => {
    const id = await started();
    for (let i = 0; i < 6; i++) await move(i % 2 === 0 ? B : A, id, 0);
    expect(await move(B, id, 0)).toEqual({ error: "illegal_move" });
  });

  it("finishes on four in a row with that player's result, and takes no more moves", async () => {
    const id = await started();
    for (const [who, column] of [[B, 0], [A, 6], [B, 1], [A, 6], [B, 2], [A, 6]] as const) {
      expect((await move(who, id, column)).error).toBeNull();
    }
    const last = await move(B, id, 3);
    expect(last).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "FOUR_IN_A_ROW", winner: "you" } } });
    expect(matches[0]).toMatchObject({ status: "FINISHED", winnerId: B, endReason: "FOUR_IN_A_ROW", openPairKey: null });
    me = A;
    expect(await getGameMatch({ matchId: id })).toMatchObject({ match: { result: { winner: "them" } } });
    expect(await move(A, id, 5)).toEqual({ error: "finished" });
  });

  it("ends the game with no result when a player has left the space", async () => {
    const id = await started();
    await move(B, id, 3);
    circleMembers.delete(B);
    expect(await move(A, id, 3)).toEqual({ error: "unavailable" });
    expect(matches[0]).toMatchObject({ status: "FINISHED", endReason: "ENDED", winnerId: null });
  });

  it("is rate limited", async () => {
    const id = await started();
    rateLimit.mockImplementation(async (name) => name !== "gameMatchMove");
    expect(await move(B, id, 3)).toEqual({ error: "rate_limited" });
    expect(matches[0].moveCount).toBe(0);
  });
});

describe("turn notices", () => {
  it("push only to a player who isn't looking, and keep one unread row per match", async () => {
    const id = await started();
    // A has never looked since inviting long ago.
    matches[0].inviterSeenAt = new Date(Date.now() - 10 * 60_000);
    pushActivity.mockReset();
    await move(B, id, 3);
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`);
    await move(A, id, 3); // A just moved: A is looking now.
    pushActivity.mockReset();
    await move(B, id, 2);
    expect(pushActivity).not.toHaveBeenCalled();
    const turnRows = notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === A);
    expect(turnRows).toHaveLength(1);
    // Opening the game marks its rows read.
    me = A;
    await getGameMatch({ matchId: id });
    expect(turnRows[0].readAt).not.toBeNull();
  });
});

describe("Game notifications setting", () => {
  it("sends the invite and turn bell rows and pushes while it is on (the default)", async () => {
    const id = await started();
    expect(notifications.some((n) => n.type === "GAME_MATCH_INVITE" && n.recipientId === B)).toBe(true);
    matches[0].inviterSeenAt = null;
    pushActivity.mockReset();
    await move(B, id, 3);
    expect(notifications.some((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === A)).toBe(true);
    expect(notifications).toContainEqual(expect.objectContaining({ recipientId: A, type: "GAME_MATCH_TURN", gameMatchId: id }));
  });

  it("sends no invite row or push to someone who turned it off; the invite and the game still work", async () => {
    users[B].gameNotifications = false;
    const id = await invited();
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(published).toHaveBeenCalled(); // the hub still refreshes
    me = B;
    expect(await getGameMatches()).toMatchObject({ error: null, matches: [{ id }] });
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toMatchObject({ error: null });
    expect(matches[0].status).toBe("ACTIVE");
  });

  it("sends no turn row or push to someone who turned it off, while the other player still gets theirs", async () => {
    users[A].gameNotifications = false;
    const id = await started();
    matches[0].inviterSeenAt = null;
    pushActivity.mockReset();
    expect(await move(B, id, 3)).toMatchObject({ error: null });
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN")).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    matches[0].inviteeSeenAt = null;
    expect(await move(A, id, 3)).toMatchObject({ error: null });
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN").map((n) => n.recipientId)).toEqual([B]);
    expect(pushActivity).toHaveBeenCalledWith(B, "GAME_MATCH_TURN", "Amara", `/games?match=${id}`);
  });

  it("sends not even the neutral hidden-chat push when it is off", async () => {
    users[B].gameNotifications = false;
    hiddenPeers[B] = [A];
    await invited();
    expect(hiddenPushes).not.toHaveBeenCalled();
    expect(notifications).toEqual([]);
  });
});

describe("resigning and lists", () => {
  it("gives this game to the other player, and the list shows it from each side", async () => {
    const id = await started();
    me = B;
    expect(await resignMatch({ matchId: id })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    expect(matches[0]).toMatchObject({ winnerId: A, status: "FINISHED" });
    me = A;
    const list = await getGameMatches();
    expect(list).toMatchObject({ error: null, matches: [{ id, result: { winner: "you" } }] });
    expect(await resignMatch({ matchId: id })).toEqual({ error: "finished" });
  });

  it("leaves blocked opponents out of the list, and their games don't exist for either side", async () => {
    const id = await started();
    blocks.add(`${A}|${B}`);
    me = A;
    expect(await getGameMatches()).toEqual({ error: null, matches: [] });
    expect(await getGameMatch({ matchId: id })).toEqual({ error: "not_found" });
    me = B;
    expect(await playMatchMove({ matchId: id, column: 3, expectedMoveCount: 0 })).toEqual({ error: "not_found" });
  });
});

describe("chess matches (Phase 4, the same infrastructure)", () => {
  async function chessStarted() {
    me = A;
    const res = await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    if (res.error) throw new Error(res.error);
    me = B;
    const answer = await respondToMatchInvite({ matchId: res.matchId, accept: true });
    if (answer.error) throw new Error(answer.error);
    return res.matchId;
  }
  async function chessMove(as: string, matchId: string, uci: string) {
    me = as;
    const m = matches.find((r) => r.id === matchId)!;
    return playMatchMove({ matchId, move: uci, expectedMoveCount: m.moveCount as number });
  }

  it("is a separate open match per game for the same pair, listed per game", async () => {
    const four = await invited();
    me = A;
    const chess = await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    expect(chess).toMatchObject({ error: null });
    expect(await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toMatchObject({ error: "already_open" });
    const chessId = (chess as { matchId: string }).matchId;
    expect((await getGameMatches({ game: "chess" })) as { matches: { id: string }[] }).toMatchObject({ matches: [{ id: chessId }] });
    expect((await getGameMatches({ game: "fourInARow" })) as { matches: { id: string }[] }).toMatchObject({ matches: [{ id: four }] });
    expect(((await getGameMatches()) as { matches: unknown[] }).matches).toHaveLength(2);
  });

  it("gives the invitee White and the first move, alternates turns, and stores UCI moves", async () => {
    const id = await chessStarted();
    expect(await chessMove(A, id, "e7e5")).toEqual({ error: "not_your_turn" });
    expect(await chessMove(B, id, "e2e4")).toMatchObject({ error: null, match: { moves: "e2e4", moveCount: 1, turn: "them", you: 1 } });
    expect(await chessMove(B, id, "d2d4")).toEqual({ error: "not_your_turn" });
    expect(await chessMove(A, id, "e7e5")).toMatchObject({ error: null, match: { moves: "e2e4 e7e5", moveCount: 2, you: 2 } });
    me = C;
    expect(await playMatchMove({ matchId: id, move: "d2d4", expectedMoveCount: 2 })).toEqual({ error: "not_found" });
  });

  it("refuses an illegal move, the wrong kind of move, and a stale board (a double tap writes once)", async () => {
    const id = await chessStarted();
    expect(await chessMove(B, id, "e2e5")).toEqual({ error: "illegal_move" });
    expect(await chessMove(B, id, "e7e5")).toEqual({ error: "illegal_move" }); // Black's pawn
    me = B;
    expect(await playMatchMove({ matchId: id, column: 3, expectedMoveCount: 0 })).toEqual({ error: "illegal_move" });
    const [first, second] = await Promise.all([
      playMatchMove({ matchId: id, move: "e2e4", expectedMoveCount: 0 }),
      playMatchMove({ matchId: id, move: "d2d4", expectedMoveCount: 0 }),
    ]);
    expect([first.error, second.error].sort()).toEqual([null, "stale"].sort());
    expect(matches[0].moveCount).toBe(1);
    // And a Four in a Row match refuses a chess move.
    const four = await started();
    me = B;
    expect(await playMatchMove({ matchId: four, move: "e2e4", expectedMoveCount: 0 })).toEqual({ error: "illegal_move" });
  });

  it("finishes on checkmate with that player's result, and takes no more moves", async () => {
    const id = await chessStarted();
    for (const [who, uci] of [[B, "f2f3"], [A, "e7e5"], [B, "g2g4"]] as const) expect((await chessMove(who, id, uci)).error).toBeNull();
    const mate = await chessMove(A, id, "d8h4");
    expect(mate).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "CHECKMATE", winner: "you" } } });
    expect(matches[0]).toMatchObject({ status: "FINISHED", winnerId: A, endReason: "CHECKMATE", openPairKey: null });
    me = B;
    expect(await getGameMatch({ matchId: id })).toMatchObject({ match: { result: { endReason: "CHECKMATE", winner: "them" } } });
    expect(await chessMove(B, id, "a2a3")).toEqual({ error: "finished" });
  });

  it("finishes on a draw (stalemate) with no one's result", async () => {
    const id = await chessStarted();
    const stalemate = "e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6 c8e6".split(" ");
    let last;
    for (let i = 0; i < stalemate.length; i++) last = await chessMove(i % 2 === 0 ? B : A, id, stalemate[i]);
    expect(last).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "DRAW", winner: null } } });
    expect(matches[0]).toMatchObject({ endReason: "DRAW", winnerId: null });
  });

  it("can be resigned (no takeback exists), and ends with no result when a player leaves the space", async () => {
    const id = await chessStarted();
    await chessMove(B, id, "e2e4");
    circleMembers.delete(B);
    expect(await chessMove(A, id, "e7e5")).toEqual({ error: "unavailable" });
    expect(matches[0]).toMatchObject({ status: "FINISHED", endReason: "ENDED", winnerId: null });
    circleMembers.add(B);
    const again = await chessStarted();
    me = A;
    expect(await resignMatch({ matchId: again })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    expect(Object.keys(actions).some((name) => /takeback|undo/i.test(name))).toBe(false);
  });

  it("notifies like any match: invite and turn rows, honouring the Game notifications switch", async () => {
    const id = await chessStarted();
    expect(notifications.some((n) => n.type === "GAME_MATCH_INVITE" && n.recipientId === B)).toBe(true);
    users[A].gameNotifications = false;
    await chessMove(B, id, "e2e4");
    expect(notifications.some((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === A)).toBe(false);
    users[A].gameNotifications = true;
    await chessMove(A, id, "e7e5");
    expect(notifications.some((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === B)).toBe(true);
  });

  it("is rate limited per move", async () => {
    const id = await chessStarted();
    rateLimit.mockImplementation(async (name) => name !== "gameMatchMove");
    expect(await chessMove(B, id, "e2e4")).toEqual({ error: "rate_limited" });
    expect(matches[0].moveCount).toBe(0);
  });
});

describe("pool and snooker matches (Phase 5, the same infrastructure; the server referees every shot)", () => {
  async function cueStarted(game: "pool" | "snooker") {
    me = A;
    const res = await inviteToMatch({ game, space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    if (res.error) throw new Error(res.error);
    me = B;
    const answer = await respondToMatchInvite({ matchId: res.matchId, accept: true });
    if (answer.error) throw new Error(answer.error);
    return res.matchId;
  }
  async function shoot(as: string, matchId: string, token: string) {
    me = as;
    const m = matches.find((r) => r.id === matchId)!;
    return playMatchMove({ matchId, move: token, expectedMoveCount: m.moveCount as number });
  }
  const BREAK = { pool: "a0p100s0f0x400y635", snooker: "a0p100s0f0x600y860" } as const;

  it("lets the invitee break (with the cue ball placed), and refuses a shot out of turn, without a placement, or of the wrong kind", async () => {
    const id = await cueStarted("pool");
    expect(await shoot(A, id, BREAK.pool)).toEqual({ error: "not_your_turn" });
    expect(await shoot(B, id, "a0p100s0f0")).toEqual({ error: "illegal_move" });
    expect(await shoot(B, id, "a0p100s0f0x900y635")).toEqual({ error: "illegal_move" }); // past the head string
    expect(await shoot(B, id, "e2e4")).toEqual({ error: "illegal_move" });
    me = B;
    expect(await playMatchMove({ matchId: id, column: 3, expectedMoveCount: 0 })).toEqual({ error: "illegal_move" });
    expect(await playMatchMove({ matchId: id, move: "a0p100s0f0x400y635x1", expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    const res = await shoot(B, id, BREAK.pool);
    expect(res).toMatchObject({ error: null, match: { moves: BREAK.pool, moveCount: 1, you: 1, game: "pool" } });
    // A chess match refuses a shot.
    me = A;
    const chess = await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    me = B;
    await respondToMatchInvite({ matchId: (chess as { matchId: string }).matchId, accept: true });
    expect(await playMatchMove({ matchId: (chess as { matchId: string }).matchId, move: BREAK.pool, expectedMoveCount: 0 })).toEqual({ error: "illegal_move" });
  });

  it("decides whose turn it is from the rules (a legal pot keeps it), and writes a double-submitted shot once", async () => {
    const id = await cueStarted("snooker");
    const [first, second] = await Promise.all([
      (async () => ((me = B), playMatchMove({ matchId: id, move: BREAK.snooker, expectedMoveCount: 0 })))(),
      (async () => ((me = B), playMatchMove({ matchId: id, move: BREAK.snooker, expectedMoveCount: 0 })))(),
    ]);
    expect([first.error, second.error].sort()).toEqual([null, "stale"].sort());
    expect(matches.find((m) => m.id === id)!.moveCount).toBe(1);
    const { replayCueMatch } = await import("@/lib/games/matches");
    const after = replayCueMatch("snooker", BREAK.snooker)!;
    me = A;
    const view = await getGameMatch({ matchId: id });
    expect(view).toMatchObject({ match: { turn: after.toMove === 1 ? "you" : "them" } });
  });

  it.each(["pool", "snooker"] as const)("plays a whole %s game shot by shot to the end, with that game's result only", async (game) => {
    const { replayCueMatch } = await import("@/lib/games/matches");
    const { chooseCueBotShot } = await import("@/lib/games/cue/bot");
    const { formatShot } = await import("@/lib/games/cue/shot");
    const id = await cueStarted(game);
    let moves = "";
    let last: Awaited<ReturnType<typeof shoot>> | null = null;
    for (let n = 0; n < 300; n++) {
      const state = replayCueMatch(game, moves)!;
      if (state.over) break;
      const token = n === 0 ? BREAK[game] : formatShot(chooseCueBotShot(state, "expert", 1234, n));
      last = await shoot(state.toMove === 0 ? B : A, id, token);
      expect(last.error, `shot ${n}`).toBeNull();
      moves = moves ? `${moves} ${token}` : token;
    }
    const final = replayCueMatch(game, moves)!;
    expect(final.over).toBe(true);
    const row = matches.find((m) => m.id === id)!;
    expect(row).toMatchObject({ status: "FINISHED", openPairKey: null });
    const winEnds = game === "pool" ? ["EIGHT_BALL", "EIGHT_BALL_FOUL", "DRAW"] : ["FINAL_BLACK", "FINAL_BLACK_FOUL", "DRAW"];
    expect(winEnds).toContain(row.endReason);
    if (final.winner !== null) expect(row.winnerId).toBe(final.winner === 0 ? B : A);
    expect(await shoot(final.toMove === 0 ? B : A, id, "a0p10s0f0")).toEqual({ error: "finished" });
  }, 120_000);
});

const { generateMoves } = await import("@/lib/games/word-tiles/movegen");
const { wordTilesDictionary } = await import("@/lib/games/word-tiles/dictionary-server");
const { WORD_TILES_EN, boardFromPublicMoves, formatMove } = await import("@/lib/games/word-tiles/rules");

describe("word tiles matches (Phase 6: the server holds the racks and the bag)", () => {
  const dict = wordTilesDictionary();

  async function wtStarted() {
    me = A;
    const res = await inviteToMatch({ game: "wordTiles", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    if (res.error) throw new Error(res.error);
    me = B;
    const ok = await respondToMatchInvite({ matchId: res.matchId, accept: true });
    if (ok.error) throw new Error(ok.error);
    return res.matchId;
  }
  async function view(as: string, matchId: string) {
    me = as;
    const res = await getGameMatch({ matchId });
    if (res.error) throw new Error(res.error);
    return res.match;
  }
  /** The best legal placement for `as` right now, as a token, from their own view only. */
  async function bestToken(as: string, matchId: string) {
    const v = await view(as, matchId);
    const board = boardFromPublicMoves(WORD_TILES_EN, v.wordTiles!.publicMoves)!;
    const { moves } = generateMoves(WORD_TILES_EN, board, v.wordTiles!.rack, dict);
    const best = [...moves].sort((a, b) => b.score - a.score)[0];
    return best ? formatMove({ kind: "place", tiles: best.tiles }) : "-";
  }
  async function wtMove(as: string, matchId: string, token: string) {
    me = as;
    const m = matches.find((r) => r.id === matchId)!;
    return playMatchMove({ matchId, move: token, expectedMoveCount: m.moveCount as number });
  }

  it("gives each match its own server-only secret, and each player only their own rack and the bag's count", async () => {
    const id = await wtStarted();
    const row = matches.find((m) => m.id === id)!;
    expect(row.secretSeed).toMatch(/^[0-9a-f]{64}$/);
    const mine = await view(B, id);
    const theirs = await view(A, id);
    expect(mine.wordTiles!.rack).toHaveLength(7);
    expect(theirs.wordTiles!.rack).toHaveLength(7);
    expect(mine.wordTiles!.bagCount).toBe(86);
    expect(mine.wordTiles!.theirTileCount).toBe(7);
    for (const [v, other] of [
      [mine, theirs.wordTiles!.rack],
      [theirs, mine.wordTiles!.rack],
    ] as const) {
      const json = JSON.stringify(v);
      expect(json).not.toContain(row.secretSeed as string);
      expect(json).not.toMatch(/secretSeed|"bag"|racks/);
      expect(json).not.toContain(`"${other}"`);
      expect(v.wordTiles!.final).toBeNull();
    }
    // The invited person goes first.
    expect(mine.turn).toBe("you");
    expect(theirs.turn).toBe("them");
  });

  it("keeps turn order, refuses a word not in the list (the turn stays), stale boards and non-players", async () => {
    const id = await wtStarted();
    expect(await wtMove(A, id, await bestToken(A, id))).toMatchObject({ error: "not_your_turn" });
    const bad = await wtMove(B, id, "P77Q78Q");
    expect(bad.error).toBe("illegal_move");
    const refusal = (bad as { refusal?: { reason: string } }).refusal;
    expect(["not_in_rack", "not_words"]).toContain(refusal?.reason);
    expect(matches.find((m) => m.id === id)!.moveCount).toBe(0);
    // A real word not in the list: use the player's own tiles in an order that isn't a word.
    const rack = (await view(B, id)).wordTiles!.rack.replace(/\?/g, "");
    const nonsense = [...rack.slice(0, 2)].sort().join("");
    if (!dict.has(nonsense)) {
      const res = await wtMove(B, id, `P77${nonsense[0]}78${nonsense[1]}`);
      expect(res).toMatchObject({ error: "illegal_move", refusal: { reason: "not_words", words: [nonsense] } });
    }
    const token = await bestToken(B, id);
    expect(await wtMove(B, id, token)).toMatchObject({ error: null });
    me = B;
    expect(await playMatchMove({ matchId: id, move: token, expectedMoveCount: 0 })).toEqual({ error: "stale" });
    me = C;
    expect(await playMatchMove({ matchId: id, move: "-", expectedMoveCount: 1 })).toEqual({ error: "not_found" });
    // The other player is told, and their view shows the public turn with its points.
    const theirs = await view(A, id);
    expect(theirs.turn).toBe("you");
    expect(theirs.wordTiles!.turns[0]).toMatchObject({ by: "them", kind: "place" });
    expect(theirs.wordTiles!.totals.them).toBeGreaterThan(0);
    expect(notifications).toContainEqual(expect.objectContaining({ recipientId: A, type: "GAME_MATCH_TURN", gameMatchId: id }));
  });

  it("shows a swap to the other player only as a count, never its tiles", async () => {
    const id = await wtStarted();
    const rack = (await view(B, id)).wordTiles!.rack;
    expect(await wtMove(B, id, `X${rack.slice(0, 3)}`)).toMatchObject({ error: null });
    const row = matches.find((m) => m.id === id)!;
    expect(row.moves).toBe(`X${rack.slice(0, 3)}`);
    const theirs = await view(A, id);
    expect(theirs.moves).toBe("X3");
    expect(theirs.wordTiles!.publicMoves).toBe("X3");
    expect(theirs.wordTiles!.turns).toEqual([{ by: "them", kind: "exchange", count: 3 }]);
    expect(JSON.stringify(theirs)).not.toContain(`X${rack.slice(0, 3)}`);
  });

  it("plays a whole game to its end on points, refuses moves after it, and keeps rate limits", async () => {
    const id = await wtStarted();
    let turns = 0;
    while (matches.find((m) => m.id === id)!.status === "ACTIVE" && turns < 400) {
      const v = await view(B, id);
      const as = v.turn === "you" ? B : A;
      const res = await wtMove(as, id, await bestToken(as, id));
      if (res.error) throw new Error(`${res.error} ${JSON.stringify((res as { refusal?: unknown }).refusal)}`);
      turns++;
    }
    const row = matches.find((m) => m.id === id)!;
    expect(row.status).toBe("FINISHED");
    expect(["FINAL_TALLY", "DRAW"]).toContain(row.endReason);
    const end = await view(B, id);
    expect(end.wordTiles!.final).not.toBeNull();
    expect(end.result).not.toBeNull();
    expect(await wtMove(B, id, "-")).toMatchObject({ error: "finished" });
    rateLimit.mockResolvedValue(false);
    expect(await wtMove(A, id, "-")).toEqual({ error: "rate_limited" });
  }, 60_000);

  it("ends with no result when a player leaves the space, and lets a player resign", async () => {
    const id = await wtStarted();
    circleMembers.delete(A);
    expect(await wtMove(B, id, await bestToken(B, id))).toEqual({ error: "unavailable" });
    expect(matches.find((m) => m.id === id)).toMatchObject({ status: "FINISHED", endReason: "ENDED" });
    circleMembers.add(A);
    const second = await wtStarted();
    me = A;
    expect(await resignMatch({ matchId: second })).toMatchObject({ error: null });
    expect(matches.find((m) => m.id === second)).toMatchObject({ endReason: "RESIGNED", winnerId: B });
  });
});
