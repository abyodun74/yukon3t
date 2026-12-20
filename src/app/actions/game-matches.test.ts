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
// Connection rows (Phase C: matches between two accepted connections), either direction.
let connections: Array<{ requesterId: string; targetId: string; status: "PENDING" | "ACCEPTED" | "DECLINED" }>;
// Every user.findMany's arguments (the connections picker), to check its page size and exact select.
const userQueries: Array<Record<string, unknown>> = [];
let hiddenPeers: Record<string, string[]>;
let unlocked: Set<string>;
let me: string;
let idSeq = 0;
const rateLimit = vi.fn<(name: string, key: string) => Promise<boolean>>();
const pushActivity = vi.fn();
// The line a variant turn push carries (see the notify-push mock), in English and French: the bell sentence, cased like
// the ordinary turn push in that language ("played their move…", "A joué son coup…").
const ACCEPTED_PUSH = { body: "accepted your game invite: you go first", bodyFr: "A accepté votre invitation à jouer : vous commencez" };
const NEXT_PUSH = {
  body: "started the next game of your best of three: you go first",
  bodyFr: "A lancé la manche suivante de votre match au meilleur des trois : vous commencez",
};
// An ordinary move's push line: the game's own turn sentence (notification-notice.ts game_turn), English and French.
const FOUR_TURN_PUSH = {
  body: "dropped a disc in your game of Four in a Row",
  bodyFr: "A fait tomber un jeton dans votre partie de Quatre en ligne",
};
const TTT_TURN_PUSH = {
  body: "placed a mark in your game of Tic-Tac-Toe",
  bodyFr: "A posé son signe dans votre partie de morpion",
};
const BOWLING_TURN_PUSH = {
  body: "bowled their frame in your game of Bowling",
  bodyFr: "A joué son carreau dans votre partie de bowling",
};
const hiddenPushes = vi.fn();
const published = vi.fn();
// Every gameMatch.findMany's where, to count the queries a read makes (one batched play-again lookup, no N+1).
const matchQueries: Record<string, unknown>[] = [];
// Creates the unique indexes refused (P2002), to show a race really met on openPairKey.
let uniqueRefusals = 0;
// Every gameMatch.create's data, as the action wrote it (before the fake fills the NULL columns).
const createdData: Row[] = [];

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
      if ("gt" in cond && !(v !== null && (v as Date).getTime() > (cond.gt as Date).getTime())) return false;
    } else if (r[key] !== value) return false;
  }
  return true;
}

const person = (id: string) => ({ id, name: users[id]?.name ?? null, username: users[id]?.username ?? null });

// The connections picker's user query (listConnectionOpponentsFor), evaluated field by field like Postgres would.
function userMatches(id: string, where: Record<string, unknown>): boolean {
  const u = users[id] as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(where)) {
    if (key === "AND") {
      if (!(value as Record<string, unknown>[]).every((w) => userMatches(id, w))) return false;
    } else if (key === "OR") {
      if (!(value as Record<string, unknown>[]).some((w) => userMatches(id, w))) return false;
    } else if (key === "id") {
      if (((value as { notIn: string[] }).notIn ?? []).includes(id)) return false;
    } else if (key === "sentConnections" || key === "receivedConnections") {
      const some = (value as { some: { targetId?: string; requesterId?: string; status: string } }).some;
      const hit = connections.some((c) =>
        key === "sentConnections"
          ? c.requesterId === id && c.targetId === some.targetId && c.status === some.status
          : c.targetId === id && c.requesterId === some.requesterId && c.status === some.status,
      );
      if (!hit) return false;
    } else if (value && typeof value === "object" && "not" in value) {
      if (u[key] === null) return false;
    } else if (value && typeof value === "object" && "contains" in value) {
      if (!String(u[key] ?? "").toLowerCase().includes(String((value as { contains: string }).contains).toLowerCase())) return false;
    } else if (u[key] !== value) return false;
  }
  return true;
}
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
// A push with its own line (notifyMatchTurn's notice variant) lands on the same spy with that line, worded in English
// and French, as a fifth argument: an ordinary push's exact four-argument match then never passes for a variant one.
vi.mock("@/lib/notify-push", () => ({
  pushActivityNotification: (...args: unknown[]) => pushActivity(...args),
  pushActivityNotificationWithBody: (recipientId: string, type: string, name: string | null, body: (locale: string) => string, url?: string) =>
    pushActivity(recipientId, type, name, url, { body: body("en"), bodyFr: body("fr") }),
}));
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
      findMany: async ({ where, take }: { where: Record<string, unknown>; take?: number }) => {
        matchQueries.push(where);
        return matches.filter((m) => matchesWhere(m, where)).slice(0, take ?? 1000).map(withPeople);
      },
      // Only ever asked for the newest match (orderBy createdAt desc): rows are kept in creation order.
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const hit = matches.filter((m) => matchesWhere(m, where));
        return hit.length > 0 ? withPeople(hit[hit.length - 1]) : null;
      },
      count: async ({ where }: { where: Record<string, unknown> }) => matches.filter((m) => matchesWhere(m, where)).length,
      create: async ({ data }: { data: Row }) => {
        createdData.push({ ...data });
        // The two unique indexes: openPairKey, and (seriesId, seriesGame) where both are set (NULLs never collide).
        const seriesTaken =
          data.seriesId != null && data.seriesGame != null && matches.some((m) => m.seriesId === data.seriesId && m.seriesGame === data.seriesGame);
        if ((data.openPairKey && matches.some((m) => m.openPairKey === data.openPairKey)) || seriesTaken) {
          uniqueRefusals++;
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
    connection: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        const hit = connections.find((c) => matchesWhere(c as unknown as Row, where));
        return hit ? { id: `cconn${hit.requesterId}${hit.targetId}` } : null;
      },
    },
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => users[where.id] ?? null,
      findMany: async (args: { where: Record<string, unknown>; take: number }) => {
        userQueries.push(args);
        return Object.keys(users)
          .filter((id) => userMatches(id, args.where))
          .sort((x, y) => users[x].name.localeCompare(users[y].name))
          .slice(0, args.take)
          .map(person);
      },
    },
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
  connections = [];
  userQueries.length = 0;
  hiddenPeers = {};
  unlocked = new Set();
  me = A;
  rateLimit.mockReset().mockResolvedValue(true);
  pushActivity.mockReset();
  hiddenPushes.mockReset();
  published.mockReset();
  matchQueries.length = 0;
  uniqueRefusals = 0;
  createdData.length = 0;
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
    // A is told the last move finished it and the game is B's ("Bola finished your game of Four in a Row: it's theirs").
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === A)).toEqual([
      expect.objectContaining({ actorId: B, messageData: "game_over:fourInARow:theirs" }),
    ]);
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
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`, FOUR_TURN_PUSH);
    expect(notifications).toContainEqual(expect.objectContaining({ recipientId: A, type: "GAME_MATCH_TURN", messageData: "game_turn:fourInARow" }));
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
    expect(pushActivity).toHaveBeenCalledWith(B, "GAME_MATCH_TURN", "Amara", `/games?match=${id}`, FOUR_TURN_PUSH);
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

  describe("telling the other player", () => {
    const turnRows = () => notifications.filter((n) => n.type === "GAME_MATCH_TURN");
    const turnPushes = () => pushActivity.mock.calls.filter((call) => call[1] === "GAME_MATCH_TURN");
    const RESIGNED_PUSH = {
      body: "resigned your game of Four in a Row: it's yours",
      bodyFr: "A abandonné votre partie de Quatre en ligne : elle est à vous",
    };
    /** A started Four in a Row game (B moves first) with A away from it since, and no turn rows yet. */
    async function startedAway() {
      const id = await started();
      matches[0].inviterSeenAt = new Date(Date.now() - 10 * 60_000);
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      pushActivity.mockReset();
      hiddenPushes.mockReset();
      return id;
    }

    it("sends the opponent (only) the resigned notice on the match's turn row, deep-linked, the push capitalised as the turn push", async () => {
      const id = await startedAway();
      me = B;
      expect(await resignMatch({ matchId: id })).toMatchObject({ error: null });
      expect(turnRows()).toEqual([
        expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: id, readAt: null, messageData: "game_over:fourInARow:resigned" }),
      ]);
      expect(turnRows()[0]).not.toHaveProperty("message");
      expect(turnPushes()).toEqual([[A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`, RESIGNED_PUSH]]);
      // The resigner is told nothing.
      expect(notifications.filter((n) => n.recipientId === B && n.type !== "GAME_MATCH_INVITE")).toEqual([]);
      expect(published).toHaveBeenCalled();
    });

    it("doesn't push an opponent who is looking at the game, but still leaves the bell row", async () => {
      const id = await started();
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      pushActivity.mockReset();
      me = B;
      await resignMatch({ matchId: id });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: A, messageData: "game_over:fourInARow:resigned" })]);
      expect(turnPushes()).toEqual([]);
    });

    it("replaces the opponent's stale unread turn row instead of adding a second one", async () => {
      const id = await startedAway();
      expect(await move(B, id, 3)).toMatchObject({ error: null });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: A, messageData: "game_turn:fourInARow", readAt: null })]);
      const rowId = turnRows()[0].id;
      me = B;
      await resignMatch({ matchId: id });
      expect(turnRows()).toEqual([
        expect.objectContaining({ id: rowId, recipientId: A, actorId: B, gameMatchId: id, messageData: "game_over:fourInARow:resigned", readAt: null }),
      ]);
    });

    it("sends nothing at all with the opponent's Game notifications switched off", async () => {
      const id = await startedAway();
      users[A].gameNotifications = false;
      me = B;
      expect(await resignMatch({ matchId: id })).toMatchObject({ error: null });
      expect(turnRows()).toEqual([]);
      expect(pushActivity).not.toHaveBeenCalled();
      expect(hiddenPushes).not.toHaveBeenCalled();
    });

    it("sends an opponent who hides the chat only the neutral push, and no row naming the game or the resigner", async () => {
      const id = await startedAway();
      hiddenPeers[A] = [B];
      me = B;
      expect(await resignMatch({ matchId: id })).toMatchObject({ error: null });
      expect(turnRows()).toEqual([]);
      expect(pushActivity).not.toHaveBeenCalled();
      expect(hiddenPushes).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(hiddenPushes.mock.calls)).not.toMatch(/Bola|Four in a Row|resigned|game/i);
    });

    it("sends at most one notice for a double tap, two devices or both players resigning at once", async () => {
      const id = await startedAway();
      matches[0].inviteeSeenAt = new Date(Date.now() - 10 * 60_000);
      const answers = await Promise.all([
        (async () => ((me = B), resignMatch({ matchId: id })))(),
        (async () => ((me = B), resignMatch({ matchId: id })))(),
      ]);
      expect(answers.filter((a) => a.error === null)).toHaveLength(1);
      expect(turnRows()).toHaveLength(1);
      expect(turnPushes()).toHaveLength(1);
      // A later tap (by either player) finds it finished and sends nothing.
      me = B;
      expect(await resignMatch({ matchId: id })).toEqual({ error: "finished" });
      me = A;
      expect(await resignMatch({ matchId: id })).toEqual({ error: "finished" });
      expect(turnRows()).toHaveLength(1);
      expect(turnPushes()).toHaveLength(1);
    });

    it("sends nothing for a game that is already over or not started", async () => {
      // Won on the board: the last move's finish notice is the only one.
      const id = await startedAway();
      for (const [as, col] of [[B, 0], [A, 1], [B, 0], [A, 1], [B, 0], [A, 1], [B, 0]] as const) {
        expect(await move(as, id, col)).toMatchObject({ error: null });
      }
      expect(matches[0].status).toBe("FINISHED");
      const before = JSON.stringify(notifications);
      const pushes = pushActivity.mock.calls.length;
      me = A;
      expect(await resignMatch({ matchId: id })).toEqual({ error: "finished" });
      expect(JSON.stringify(notifications)).toBe(before);
      expect(pushActivity.mock.calls.length).toBe(pushes);
      // Lapsed after a week without a move (ABANDONED): nothing.
      const idle = await started();
      Object.assign(matches.find((m) => m.id === idle)!, { lastMoveAt: new Date(Date.now() - 8 * 86_400_000), respondedAt: new Date(Date.now() - 8 * 86_400_000) });
      const rows = notifications.length;
      me = B;
      expect(await resignMatch({ matchId: idle })).toEqual({ error: "finished" });
      expect(matches.find((m) => m.id === idle)).toMatchObject({ status: "FINISHED", endReason: "ABANDONED" });
      expect(notifications.length).toBe(rows);
      // An invite nobody answered yet: nothing.
      me = A;
      const open = await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
      if (open.error) throw new Error(open.error);
      expect(await resignMatch({ matchId: open.matchId })).toEqual({ error: "not_invited" });
      expect(notifications.length).toBe(rows + 1);
    });

    it("words a resigned game of a best of three as 'resigned your game', and the series carries on", async () => {
      me = A;
      const invitedRes = await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B, bestOf: 3 });
      if (invitedRes.error) throw new Error(invitedRes.error);
      me = B;
      await respondToMatchInvite({ matchId: invitedRes.matchId, accept: true });
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      me = A;
      expect(await resignMatch({ matchId: invitedRes.matchId })).toMatchObject({ error: null, match: { series: { game: 1, over: false } } });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: B, actorId: A, messageData: "game_over:fourInARow:resigned" })]);
    });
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
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === B)).toEqual([
      expect.objectContaining({ actorId: A, messageData: "game_over:chess:theirs" }),
    ]);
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
    // The last move was B's (an odd number of moves): A's row says it finished in a draw.
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === A)).toEqual([
      expect.objectContaining({ actorId: B, messageData: "game_over:chess:draw" }),
    ]);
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
    notifications = [];
    expect(await resignMatch({ matchId: again })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    // Resigning tells the other player only, worded for Chess.
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN")).toEqual([
      expect.objectContaining({ recipientId: B, actorId: A, gameMatchId: again, messageData: "game_over:chess:resigned" }),
    ]);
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

describe("play again (Phase B)", () => {
  const { playAgain } = actions;
  const rematchesOf = (id: string) => matches.filter((m) => m.rematchOfId === id);
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;

  /** A started Four in a Row game (A invited, B moves first) that A resigns: FINISHED, RESIGNED, B's game. */
  async function finished(space: { kind: "CIRCLE" | "COLLAB"; id: string } = { kind: "CIRCLE", id: CIRCLE }) {
    const id = await invited(space);
    me = B;
    const accepted = await respondToMatchInvite({ matchId: id, accept: true });
    if (accepted.error) throw new Error(accepted.error);
    me = A;
    const resigned = await resignMatch({ matchId: id });
    if (resigned.error) throw new Error(resigned.error);
    return id;
  }

  async function ask(as: string, matchId: string) {
    me = as;
    return playAgain({ matchId });
  }

  async function view(as: string, matchId: string) {
    me = as;
    const res = await getGameMatch({ matchId });
    if (res.error) throw new Error(res.error);
    return res.match;
  }

  it("is offered only on a finished game with a real result, never while open or after ABANDONED / ENDED", async () => {
    const id = await invited();
    expect((await view(A, id)).playAgain).toBeNull();
    expect(await ask(A, id)).toEqual({ error: "unavailable" });
    me = B;
    await respondToMatchInvite({ matchId: id, accept: true });
    expect((await view(B, id)).playAgain).toBeNull();
    expect(await ask(B, id)).toEqual({ error: "unavailable" });
    me = A;
    await resignMatch({ matchId: id });
    expect((await view(A, id)).playAgain).toEqual({ state: "available" });
    expect((await view(B, id)).playAgain).toEqual({ state: "available" });
    for (const endReason of ["ABANDONED", "ENDED"] as const) {
      Object.assign(matches[0], { endReason, winnerId: null });
      expect((await view(A, id)).playAgain, endReason).toBeNull();
      expect(await ask(A, id), endReason).toEqual({ error: "unavailable" });
      expect(await ask(B, id), endReason).toEqual({ error: "unavailable" });
    }
    // A draw is a real result.
    Object.assign(matches[0], { endReason: "DRAW", winnerId: null });
    expect((await view(A, id)).playAgain).toEqual({ state: "available" });
    expect(matches).toHaveLength(1);
  });

  it("invites the same person to the same game, space and level, the caller inviting and the other player moving first", async () => {
    const prev = await finished({ kind: "COLLAB", id: COLLAB });
    matches[0].level = "expert";
    notifications = [];
    pushActivity.mockReset();
    published.mockReset();
    const res = await ask(B, prev);
    expect(res).toMatchObject({ error: null });
    const next = idOf(res);
    expect(rematchesOf(prev)).toHaveLength(1);
    expect(matches.find((m) => m.id === next)).toMatchObject({
      gameKey: "fourInARow",
      spaceKind: "COLLAB",
      collabId: COLLAB,
      circleId: null,
      inviterId: B,
      inviteeId: A,
      // B moved first last time (the invitee), so A moves first now, whoever asked.
      firstMoverId: A,
      level: "expert",
      rematchOfId: prev,
      isGroup: false,
      status: "INVITED",
      openPairKey: `fourInARow:${A}:${B}`,
      moves: "",
    });
    // An ordinary invite: A gets the bell row and the push, both hubs are told.
    expect(notifications).toEqual([expect.objectContaining({ recipientId: A, actorId: B, type: "GAME_MATCH_INVITE", gameMatchId: next })]);
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_INVITE", "Bola", `/games?match=${next}`);
    expect(pushActivity).toHaveBeenCalledTimes(1);
    expect(published).toHaveBeenCalledWith(
      expect.arrayContaining([
        { channel: `game-matches:${A}`, event: "changed" },
        { channel: `game-matches:${B}`, event: "changed" },
      ]),
    );
    // Each side sees where it stands on the finished game, and the new game opens as any invite.
    expect((await view(B, prev)).playAgain).toEqual({ state: "invitedByYou", matchId: next });
    expect((await view(A, prev)).playAgain).toEqual({ state: "invitedYou", matchId: next });
    expect(await view(A, next)).toMatchObject({ status: "INVITED", youInvited: false, you: 1, playAgain: null });
  });

  it("answers a second tap or a second device with the same match: one row, one notification", async () => {
    const prev = await finished();
    notifications = [];
    pushActivity.mockReset();
    const [first, second] = await Promise.all([
      (async () => ((me = A), playAgain({ matchId: prev })))(),
      (async () => ((me = A), playAgain({ matchId: prev })))(),
    ]);
    expect(first).toMatchObject({ error: null });
    expect(second).toEqual(first);
    expect(uniqueRefusals).toBe(1);
    expect(rematchesOf(prev)).toHaveLength(1);
    expect(await ask(A, prev)).toEqual(first);
    expect(rematchesOf(prev)).toHaveLength(1);
    expect(notifications.filter((n) => n.type === "GAME_MATCH_INVITE")).toHaveLength(1);
    expect(pushActivity).toHaveBeenCalledTimes(1);
    expect(rematchesOf(prev)[0]).toMatchObject({ inviterId: A, status: "INVITED" });
  });

  it("starts the game, in one row, when both players ask at the same moment", async () => {
    const prev = await finished();
    const [fromA, fromB] = await Promise.all([
      (async () => ((me = A), playAgain({ matchId: prev })))(),
      (async () => ((me = B), playAgain({ matchId: prev })))(),
    ]);
    expect(fromA).toMatchObject({ error: null });
    expect(fromB).toEqual(fromA);
    // They met on the pair's unique key: the second create was refused and answered (accepted) the first one's row.
    expect(uniqueRefusals).toBe(1);
    const rows = rematchesOf(prev);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: idOf(fromA), status: "ACTIVE", firstMoverId: A });
    expect((await view(A, prev)).playAgain).toEqual({ state: "started", matchId: rows[0].id });
    expect((await view(B, prev)).playAgain).toEqual({ state: "started", matchId: rows[0].id });
  });

  it("accepts the other player's ask (as answering their invite does), and then only opens it", async () => {
    const prev = await finished();
    const next = idOf(await ask(A, prev));
    published.mockReset();
    pushActivity.mockReset();
    // Accepting doesn't touch B's own invite limiters.
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite" && name !== "gameMatchInvitePair");
    expect(await ask(B, prev)).toEqual({ error: null, matchId: next });
    expect(matches.find((m) => m.id === next)).toMatchObject({ status: "ACTIVE", inviterId: A, inviteeId: B, firstMoverId: A });
    expect(matches.find((m) => m.id === next)!.respondedAt).toBeInstanceOf(Date);
    expect(notifications.find((n) => n.gameMatchId === next && n.recipientId === B)!.readAt).not.toBeNull();
    expect(published).toHaveBeenCalled();
    // A moves first: A gets the turn bell row ("accepted your game invite: you go first"), but no push (A asked a moment
    // ago, so A is looking). (B's row about A resigning `prev` is about the other match.)
    expect(notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.gameMatchId !== prev)).toEqual([
      expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: next, messageData: "game_accepted_you_first" }),
    ]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(rateLimit).not.toHaveBeenCalledWith("gameMatchInvite", B);
    rateLimit.mockResolvedValue(true);
    // Asking again, from either side, opens it; it is A's turn (the first move alternated).
    expect(await ask(A, prev)).toEqual({ error: null, matchId: next });
    expect(await ask(B, prev)).toEqual({ error: null, matchId: next });
    expect(rematchesOf(prev)).toHaveLength(1);
    expect(await view(A, next)).toMatchObject({ status: "ACTIVE", you: 1, turn: "you" });
    // Once played, it still is the finished game's play-again game.
    me = A;
    await resignMatch({ matchId: next });
    expect((await view(B, prev)).playAgain).toEqual({ state: "started", matchId: next });
    expect(await ask(B, prev)).toEqual({ error: null, matchId: next });
    expect(rematchesOf(prev)).toHaveLength(1);
  });

  describe("telling the inviter it is their turn when they move first", () => {
    const turnRows = () => notifications.filter((n) => n.type === "GAME_MATCH_TURN");
    const turnPushes = () => pushActivity.mock.calls.filter((call) => call[1] === "GAME_MATCH_TURN");

    /** A's play-again invite (A inviter, A moves first), A away from the game since. */
    async function inviterFirst() {
      const prev = await finished();
      const next = idOf(await ask(A, prev));
      matches.find((m) => m.id === next)!.inviterSeenAt = new Date(Date.now() - 10 * 60_000);
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      pushActivity.mockReset();
      hiddenPushes.mockReset();
      return { prev, next };
    }

    it("sends the bell row and the push, once, when B accepts by tapping Play again", async () => {
      const { prev, next } = await inviterFirst();
      expect(await ask(B, prev)).toEqual({ error: null, matchId: next });
      // "Bola accepted your game invite: you go first", not "played their move": the variant rides the turn row.
      expect(turnRows()).toEqual([
        expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: next, readAt: null, messageData: "game_accepted_you_first" }),
      ]);
      expect(turnRows()[0]).not.toHaveProperty("message");
      expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${next}`, ACCEPTED_PUSH);
      expect(pushActivity).toHaveBeenCalledTimes(1);
      // Asking again only opens it: nothing more is sent.
      await ask(B, prev);
      await ask(A, prev);
      expect(turnRows()).toHaveLength(1);
      expect(pushActivity).toHaveBeenCalledTimes(1);
    });

    it("sends the same when B accepts the invite itself (respondToMatchInvite)", async () => {
      const { next } = await inviterFirst();
      me = B;
      expect(await respondToMatchInvite({ matchId: next, accept: true })).toMatchObject({ error: null });
      expect(turnRows()).toEqual([
        expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: next, messageData: "game_accepted_you_first" }),
      ]);
      expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${next}`, ACCEPTED_PUSH);
      expect(pushActivity).toHaveBeenCalledTimes(1);
    });

    it("replaces the variant when an ordinary move later bumps the same unread row, which then pushes the game's turn line", async () => {
      const { next } = await inviterFirst();
      me = B;
      await respondToMatchInvite({ matchId: next, accept: true });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: A, messageData: "game_accepted_you_first", readAt: null })]);
      // A moves (B is told), then B moves: A's still-unread row is bumped as an ordinary move.
      expect(await move(A, next, 3)).toMatchObject({ error: null });
      matches.find((m) => m.id === next)!.inviterSeenAt = new Date(Date.now() - 10 * 60_000);
      pushActivity.mockReset();
      expect(await move(B, next, 3)).toMatchObject({ error: null });
      const forA = turnRows().filter((n) => n.recipientId === A);
      expect(forA).toEqual([
        expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: next, messageData: "game_turn:fourInARow", readAt: null }),
      ]);
      expect(pushActivity.mock.calls).toEqual([[A, "GAME_MATCH_TURN", "Bola", `/games?match=${next}`, FOUR_TURN_PUSH]]);
      // B's row from A's ordinary move never carried a variant.
      expect(turnRows().filter((n) => n.recipientId === B)).toEqual([expect.objectContaining({ messageData: "game_turn:fourInARow" })]);
    });

    it("also for an ordinary invite on a legacy-style row whose inviter moves first", async () => {
      const id = await invited();
      matches[0].firstMoverId = A;
      matches[0].inviterSeenAt = null;
      pushActivity.mockReset();
      me = B;
      await respondToMatchInvite({ matchId: id, accept: true });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: id, messageData: "game_accepted_you_first" })]);
      expect(turnPushes()).toEqual([[A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`, ACCEPTED_PUSH]]);
    });

    it("sends no turn notice to anyone when the accepter moves first (every ordinary invite)", async () => {
      const id = await invited();
      matches[0].inviterSeenAt = null;
      matches[0].inviteeSeenAt = null;
      pushActivity.mockReset();
      me = B;
      await respondToMatchInvite({ matchId: id, accept: true });
      expect(matches[0]).toMatchObject({ status: "ACTIVE", firstMoverId: B });
      expect(turnRows()).toEqual([]);
      expect(turnPushes()).toEqual([]);
      // A play-again invite whose invitee moves first: the same. (A's resignation tells B, on that match's row.)
      me = A;
      await resignMatch({ matchId: id });
      expect(turnRows()).toEqual([expect.objectContaining({ recipientId: B, gameMatchId: id, messageData: "game_over:fourInARow:resigned" })]);
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      const next = idOf(await ask(B, id));
      expect(matches.find((m) => m.id === next)).toMatchObject({ inviterId: B, inviteeId: A, firstMoverId: A });
      matches.find((m) => m.id === next)!.inviterSeenAt = null;
      pushActivity.mockReset();
      expect(await ask(A, id)).toEqual({ error: null, matchId: next });
      expect(matches.find((m) => m.id === next)!.status).toBe("ACTIVE");
      expect(turnRows()).toEqual([]);
      expect(turnPushes()).toEqual([]);
    });

    it("honours the inviter's Game notifications switch, and sends a hidden-chat peer only the neutral push", async () => {
      const { prev, next } = await inviterFirst();
      users[A].gameNotifications = false;
      expect(await ask(B, prev)).toEqual({ error: null, matchId: next });
      expect(matches.find((m) => m.id === next)!.status).toBe("ACTIVE");
      expect(turnRows()).toEqual([]);
      expect(pushActivity).not.toHaveBeenCalled();
      expect(hiddenPushes).not.toHaveBeenCalled();

      users[A].gameNotifications = true;
      me = A;
      await resignMatch({ matchId: next });
      // A moved first in `next`, so B moves first in the game B now asks for: B is the inviter moving first.
      const fourth = idOf(await ask(B, next));
      expect(matches.find((m) => m.id === fourth)).toMatchObject({ inviterId: B, firstMoverId: B });
      matches.find((m) => m.id === fourth)!.inviterSeenAt = null;
      hiddenPeers[B] = [A];
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      pushActivity.mockReset();
      hiddenPushes.mockReset();
      expect(await ask(A, next)).toEqual({ error: null, matchId: fourth });
      expect(turnRows()).toEqual([]);
      expect(pushActivity).not.toHaveBeenCalled();
      expect(hiddenPushes).toHaveBeenCalledTimes(2);
    });

    it("sends it at most once when both players ask at the same moment", async () => {
      const prev = await finished();
      notifications = notifications.filter((n) => n.type !== "GAME_MATCH_TURN");
      pushActivity.mockReset();
      const [fromA, fromB] = await Promise.all([
        (async () => ((me = A), playAgain({ matchId: prev })))(),
        (async () => ((me = B), playAgain({ matchId: prev })))(),
      ]);
      expect(fromB).toEqual(fromA);
      const row = rematchesOf(prev)[0];
      expect(row).toMatchObject({ status: "ACTIVE", firstMoverId: A });
      // Only when A's create won (A the inviter, moving first) is A told, and then exactly once.
      const expected = row.inviterId === A ? 1 : 0;
      expect(turnRows()).toHaveLength(expected);
      expect(turnPushes().length).toBeLessThanOrEqual(expected);
    });
  });

  it("alternates the first move game after game (B, then A, then B, then A), whoever asks", async () => {
    const m1 = await finished();
    expect(matches.find((m) => m.id === m1)).toMatchObject({ inviterId: A, firstMoverId: B });
    const m2 = idOf(await ask(A, m1));
    expect(matches.find((m) => m.id === m2)).toMatchObject({ inviterId: A, inviteeId: B, firstMoverId: A, rematchOfId: m1 });
    await ask(B, m1);
    expect(await view(A, m2)).toMatchObject({ status: "ACTIVE", you: 1, turn: "you" });
    me = B;
    await resignMatch({ matchId: m2 });
    const m3 = idOf(await ask(A, m2));
    expect(matches.find((m) => m.id === m3)).toMatchObject({ inviterId: A, inviteeId: B, firstMoverId: B, rematchOfId: m2 });
    await ask(B, m2);
    expect(await view(B, m3)).toMatchObject({ status: "ACTIVE", you: 1, turn: "you" });
    me = A;
    await resignMatch({ matchId: m3 });
    const m4 = idOf(await ask(B, m3));
    expect(matches.find((m) => m.id === m4)).toMatchObject({ inviterId: B, inviteeId: A, firstMoverId: A, rematchOfId: m3 });
  });

  it("reads a row from before the first-mover column (null: the invitee moved first), so the old inviter goes first next", async () => {
    const prev = await finished();
    matches[0].firstMoverId = null;
    const fromB = idOf(await ask(B, prev));
    expect(matches.find((m) => m.id === fromB)).toMatchObject({ inviterId: B, inviteeId: A, firstMoverId: A });
  });

  it("deals Word Tiles from a new secret (a new bag), never the finished game's", async () => {
    me = A;
    const prev = idOf(await inviteToMatch({ game: "wordTiles", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    me = B;
    await respondToMatchInvite({ matchId: prev, accept: true });
    await resignMatch({ matchId: prev });
    const next = idOf(await ask(B, prev));
    const old = matches.find((m) => m.id === prev)!;
    const fresh = matches.find((m) => m.id === next)!;
    expect(fresh).toMatchObject({ gameKey: "wordTiles", inviterId: B, firstMoverId: A, rematchOfId: prev });
    expect(fresh.secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(fresh.secretSeed).not.toBe(old.secretSeed);
    me = A;
    await respondToMatchInvite({ matchId: next, accept: true });
    expect(await view(A, next)).toMatchObject({ you: 1, turn: "you", wordTiles: { bagCount: 86 } });
  });

  it("refuses a non-player, a blocked pair and a locked hidden-chat peer exactly as the other actions do", async () => {
    const prev = await finished();
    expect(await ask(C, prev)).toEqual({ error: "not_found" });
    expect(await ask(A, "cnotamatch01")).toEqual({ error: "not_found" });
    expect(await ask(A, "")).toEqual({ error: "invalid" });
    blocks.add(`${B}|${A}`);
    expect(await ask(A, prev)).toEqual({ error: "not_found" });
    expect(await ask(B, prev)).toEqual({ error: "not_found" });
    blocks.clear();
    hiddenPeers[A] = [B];
    expect(await ask(A, prev)).toEqual({ error: "hidden_locked" });
    expect(rematchesOf(prev)).toHaveLength(0);
    unlocked.add(A);
    expect(await ask(A, prev)).toMatchObject({ error: null });
    expect(rematchesOf(prev)).toHaveLength(1);
  });

  it("refuses when the two can no longer play there (someone left, an account suspended)", async () => {
    const prev = await finished();
    notifications = [];
    circleMembers.delete(B);
    expect(await ask(A, prev)).toEqual({ error: "unavailable" });
    circleMembers.add(B);
    users[B].status = "SUSPENDED";
    expect(await ask(A, prev)).toEqual({ error: "unavailable" });
    users[B] = verified("Bola");
    expect(rematchesOf(prev)).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    // The other player's ask can't be accepted once the two can't play: it is taken back, nothing starts.
    const next = idOf(await ask(A, prev));
    circleMembers.delete(A);
    expect(await ask(B, prev)).toEqual({ error: "unavailable" });
    expect(matches.find((m) => m.id === next)).toMatchObject({ status: "CANCELLED", openPairKey: null });
    expect(notifications.filter((n) => n.gameMatchId === next)).toHaveLength(0);
  });

  it("answers already_open, with its id, when the pair already has another open game of this game (the unique key)", async () => {
    const prev = await finished();
    me = B;
    const openId = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: A }));
    notifications = [];
    expect(await ask(A, prev)).toEqual({ error: "already_open", matchId: openId });
    expect(await ask(B, prev)).toEqual({ error: "already_open", matchId: openId });
    expect(rematchesOf(prev)).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  it("is rate limited (the manage limiter, then the invite limiters) and keeps the open-invite cap, before anything is written", async () => {
    const prev = await finished();
    rateLimit.mockImplementation(async (name) => name !== "gameMatchManage");
    expect(await ask(A, prev)).toEqual({ error: "rate_limited" });
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite");
    expect(await ask(A, prev)).toEqual({ error: "rate_limited" });
    rateLimit.mockImplementation(async (name, key) => !(name === "gameMatchInvitePair" && key === `${A}:${B}`));
    expect(await ask(A, prev)).toEqual({ error: "rate_limited" });
    rateLimit.mockResolvedValue(true);
    for (let i = 0; i < 10; i++) {
      matches.push({ id: `cfiller${i}`, isGroup: false, inviterId: A, inviteeId: `cother${i}`, status: "INVITED", inviteExpiresAt: new Date(Date.now() + 60_000) });
    }
    expect(await ask(A, prev)).toEqual({ error: "too_many_invites" });
    expect(rematchesOf(prev)).toHaveLength(0);
  });

  it("offers it again once a play-again invite was declined, taken back or ran out", async () => {
    const prev = await finished();
    const declined = idOf(await ask(A, prev));
    me = B;
    await respondToMatchInvite({ matchId: declined, accept: false });
    expect((await view(A, prev)).playAgain).toEqual({ state: "available" });
    const cancelled = idOf(await ask(A, prev));
    expect(cancelled).not.toBe(declined);
    me = A;
    await cancelMatchInvite({ matchId: cancelled });
    expect((await view(B, prev)).playAgain).toEqual({ state: "available" });
    const lapsing = idOf(await ask(A, prev));
    matches.find((m) => m.id === lapsing)!.inviteExpiresAt = new Date(Date.now() - 1);
    // Ran out: available even before anything settles it; asking settles it and starts afresh from the asker.
    expect((await view(B, prev)).playAgain).toEqual({ state: "available" });
    const fresh = idOf(await ask(B, prev));
    expect(matches.find((m) => m.id === lapsing)).toMatchObject({ status: "EXPIRED", openPairKey: null });
    expect(matches.find((m) => m.id === fresh)).toMatchObject({ status: "INVITED", inviterId: B, firstMoverId: A, rematchOfId: prev });
  });

  it("works out the list's play-again states in one lookup, with no query per game", async () => {
    const first = await finished();
    me = A;
    const chessId = idOf(await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    me = B;
    await respondToMatchInvite({ matchId: chessId, accept: true });
    await resignMatch({ matchId: chessId });
    const next = idOf(await ask(B, first));
    matchQueries.length = 0;
    me = A;
    const list = await getGameMatches();
    expect(list.error).toBeNull();
    const views = (list as { matches: Array<{ id: string; playAgain: unknown }> }).matches;
    expect(views.find((v) => v.id === first)!.playAgain).toEqual({ state: "invitedYou", matchId: next });
    expect(views.find((v) => v.id === chessId)!.playAgain).toEqual({ state: "available" });
    expect(views.find((v) => v.id === next)!.playAgain).toBeNull();
    expect(matchQueries.filter((w) => "rematchOfId" in w)).toHaveLength(1);
    // Nothing in the list finished with a result: no lookup at all.
    matches = matches.filter((m) => m.status !== "FINISHED");
    matchQueries.length = 0;
    await getGameMatches();
    expect(matchQueries.filter((w) => "rematchOfId" in w)).toHaveLength(0);
  });

  it("honours the other player's Game notifications switch", async () => {
    const prev = await finished();
    users[B].gameNotifications = false;
    notifications = [];
    pushActivity.mockReset();
    expect(await ask(A, prev)).toMatchObject({ error: null });
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).not.toHaveBeenCalled();
  });

  it("sends someone hiding their chat with the asker only the neutral push, as any invite", async () => {
    const prev = await finished();
    hiddenPeers[B] = [A];
    notifications = [];
    pushActivity.mockReset();
    expect(await ask(A, prev)).toMatchObject({ error: null });
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).toHaveBeenCalledTimes(2);
  });
});

describe("matches between connections (Phase C)", () => {
  const { playAgain } = actions;
  const CONN = { kind: "CONNECTION" as const };
  const D = "cplayerdddd1";
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;

  beforeEach(() => {
    // No Circle or Collab in common: the accepted connection alone is the venue.
    circleMembers = new Set();
    collabMembers = new Set();
    connections = [{ requesterId: A, targetId: B, status: "ACCEPTED" }];
  });

  async function connInvited(game: "fourInARow" | "chess" = "fourInARow") {
    me = A;
    const res = await inviteToMatch({ game, space: CONN, inviteeId: B });
    if (res.error) throw new Error(res.error);
    return res.matchId;
  }

  async function connStarted() {
    const id = await connInvited();
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
    return id;
  }

  it("invites an accepted connection (either way round) with no Circle or Collab, notified like any invite", async () => {
    const id = await connInvited();
    expect(matches[0]).toMatchObject({
      id,
      spaceKind: "CONNECTION",
      circleId: null,
      collabId: null,
      isGroup: false,
      inviterId: A,
      inviteeId: B,
      firstMoverId: B,
      status: "INVITED",
      openPairKey: `fourInARow:${A}:${B}`,
    });
    expect(notifications).toEqual([expect.objectContaining({ recipientId: B, actorId: A, type: "GAME_MATCH_INVITE", gameMatchId: id })]);
    expect(pushActivity).toHaveBeenCalledWith(B, "GAME_MATCH_INVITE", "Amara", `/games?match=${id}`);
    me = B;
    expect(await getGameMatch({ matchId: id })).toMatchObject({
      error: null,
      match: { space: { kind: "CONNECTION", id: null, name: null }, status: "INVITED", youInvited: false, you: 1 },
    });
    // The connection was asked for by the other side: the same.
    matches = [];
    connections = [{ requesterId: B, targetId: A, status: "ACCEPTED" }];
    expect(await connInvited()).toMatch(/^cmatch/);
  });

  it("refuses a non-connection, a pending or declined request, blocks either way, inactive, unverified, guest and demo accounts, all alike", async () => {
    const tryInvite = (inviteeId: string) => inviteToMatch({ game: "fourInARow", space: CONN, inviteeId });
    me = A;
    expect(await tryInvite(C)).toEqual({ error: "unavailable" });
    // Sharing a Circle is not a connection.
    circleMembers = new Set([A, C]);
    expect(await tryInvite(C)).toEqual({ error: "unavailable" });
    for (const status of ["PENDING", "DECLINED"] as const) {
      connections = [{ requesterId: A, targetId: B, status }];
      expect(await tryInvite(B), status).toEqual({ error: "unavailable" });
    }
    connections = [{ requesterId: A, targetId: B, status: "ACCEPTED" }];
    blocks.add(`${A}|${B}`);
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    blocks = new Set([`${B}|${A}`]);
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    blocks.clear();
    users[B].status = "SUSPENDED";
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), emailVerified: null };
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), isGuestPreview: true };
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), isAppReviewDemo: true };
    expect(await tryInvite(B)).toEqual({ error: "unavailable" });
    users[B] = verified("Bola");
    expect(await tryInvite(A)).toEqual({ error: "self" });
    // A hidden-chat peer stays behind the PIN.
    hiddenPeers[A] = [B];
    expect(await tryInvite(B)).toEqual({ error: "hidden_locked" });
    expect(matches).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    unlocked.add(A);
    expect(await tryInvite(B)).toMatchObject({ error: null });
  });

  it("refuses someone A is not connected with, even when A has other connections (and a connection's connection)", async () => {
    connections = [
      { requesterId: A, targetId: C, status: "ACCEPTED" },
      { requesterId: C, targetId: B, status: "ACCEPTED" },
    ];
    me = A;
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: B })).toEqual({ error: "unavailable" });
    expect(matches).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    // The picker doesn't offer B either; C, A's own connection, is offered and invitable.
    const listed = await searchMatchOpponents({ space: CONN });
    expect(listed.error).toBeNull();
    expect((listed as { people: Array<{ id: string }> }).people.map((p) => p.id)).toEqual([C]);
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: C })).toMatchObject({ error: null });
  });

  it("validates the venue: CONNECTION takes no id, and a Circle invite still needs the Circle", async () => {
    me = A;
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CONNECTION", id: CIRCLE } as never, inviteeId: B })).toEqual({ error: "invalid" });
    expect(await searchMatchOpponents({ space: { kind: "CONNECTION", id: CIRCLE } as never })).toEqual({ error: "invalid" });
    expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B })).toEqual({ error: "unavailable" });
    expect(matches).toHaveLength(0);
  });

  it("lists only invitable accepted connections, by name, searchable, with an exact select and the picker's page size", async () => {
    const E = "cplayereeee1";
    const F = "cplayerffff1";
    const G = "cplayergggg1";
    const H = "cplayerhhhh1";
    const I = "cplayeriiii1";
    const J = "cplayerjjjj1";
    users[D] = verified("Dayo");
    users[E] = { ...verified("Efe"), status: "SUSPENDED" };
    users[F] = { ...verified("Femi"), isGuestPreview: true };
    users[G] = { ...verified("Gbenga"), emailVerified: null };
    users[H] = { ...verified("Hauwa"), isAppReviewDemo: true };
    users[I] = verified("Ife");
    users[J] = { ...verified("Jide"), emailVerified: null, phoneVerifiedAt: new Date("2026-01-01") };
    connections = [
      { requesterId: A, targetId: B, status: "ACCEPTED" },
      { requesterId: D, targetId: A, status: "ACCEPTED" },
      { requesterId: A, targetId: E, status: "ACCEPTED" },
      { requesterId: A, targetId: F, status: "ACCEPTED" },
      { requesterId: G, targetId: A, status: "ACCEPTED" },
      { requesterId: A, targetId: H, status: "ACCEPTED" },
      { requesterId: A, targetId: I, status: "PENDING" },
      { requesterId: J, targetId: A, status: "ACCEPTED" },
      // C is connected to B, not to A.
      { requesterId: C, targetId: B, status: "ACCEPTED" },
    ];
    me = A;
    const ids = async (query?: string) => {
      const res = await searchMatchOpponents({ space: CONN, query });
      if (res.error) throw new Error(res.error);
      return res.people.map((p) => p.id);
    };
    expect(await ids()).toEqual([B, D, J]);
    expect(await searchMatchOpponents({ space: CONN })).toEqual({
      error: null,
      people: [
        { id: B, name: "Bola", username: "bola" },
        { id: D, name: "Dayo", username: "dayo" },
        { id: J, name: "Jide", username: "jide" },
      ],
    });
    expect(await ids("da")).toEqual([D]);
    expect(await ids("JIDE")).toEqual([J]);
    blocks.add(`${D}|${A}`);
    hiddenPeers[A] = [B];
    expect(await ids()).toEqual([J]);
    unlocked.add(A);
    expect(await ids()).toEqual([B, J]);
    const { MATCH_OPPONENT_PAGE } = await import("@/lib/games/matches");
    expect(userQueries.length).toBeGreaterThan(0);
    for (const q of userQueries) {
      expect(q.take).toBe(MATCH_OPPONENT_PAGE);
      expect(q.select).toEqual({ id: true, name: true, username: true });
    }
    // No Circle or Collab is needed, and nobody is listed for someone with no connections.
    me = C;
    connections = [];
    expect(await searchMatchOpponents({ space: CONN })).toEqual({ error: null, people: [] });
    // The read limiter applies.
    rateLimit.mockImplementation(async (name) => name !== "gameMatchRead");
    expect(await searchMatchOpponents({ space: CONN })).toEqual({ error: "rate_limited" });
  });

  it("plays like any match: accept, turns, resign, cancel, decline, and the list shows it as Connections", async () => {
    const id = await connStarted();
    expect(matches[0].status).toBe("ACTIVE");
    expect(await move(A, id, 3)).toEqual({ error: "not_your_turn" });
    expect(await move(B, id, 3)).toMatchObject({ error: null, match: { moves: "3", turn: "them", space: { kind: "CONNECTION" } } });
    expect(await move(A, id, 4)).toMatchObject({ error: null, match: { moves: "34" } });
    me = A;
    expect(await getGameMatches()).toMatchObject({ error: null, matches: [{ id, space: { kind: "CONNECTION", id: null, name: null } }] });
    expect(await resignMatch({ matchId: id })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    expect(matches[0]).toMatchObject({ status: "FINISHED", winnerId: B, openPairKey: null });
    const cancelled = await connInvited("chess");
    expect(await cancelMatchInvite({ matchId: cancelled })).toEqual({ error: null });
    expect(matches.find((m) => m.id === cancelled)).toMatchObject({ status: "CANCELLED", openPairKey: null });
    const declined = await connInvited("chess");
    me = B;
    expect(await respondToMatchInvite({ matchId: declined, accept: false })).toMatchObject({ error: null, match: { status: "DECLINED" } });
  });

  it("finishes on four in a row with that player's result", async () => {
    const id = await connStarted();
    for (const [who, column] of [[B, 0], [A, 6], [B, 1], [A, 6], [B, 2], [A, 6]] as const) {
      expect((await move(who, id, column)).error).toBeNull();
    }
    expect(await move(B, id, 3)).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "FOUR_IN_A_ROW", winner: "you" } } });
  });

  it("lapses like any match: an unanswered invite expires, an idle game is abandoned", async () => {
    const id = await connInvited();
    matches[0].inviteExpiresAt = new Date(Date.now() - 1);
    me = B;
    expect(await getGameMatches()).toEqual({ error: null, matches: [] });
    expect(matches[0]).toMatchObject({ status: "EXPIRED", openPairKey: null });
    expect(notifications.filter((n) => n.gameMatchId === id)).toHaveLength(0);
    const active = await connStarted();
    matches.find((m) => m.id === active)!.respondedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    me = A;
    expect(await getGameMatches()).toMatchObject({ matches: [{ id: active, status: "FINISHED", result: { endReason: "ABANDONED" } }] });
  });

  it("ends with no result on the next action once the connection is gone (an invite is cancelled, a game ended)", async () => {
    const pending = await connInvited();
    connections = [];
    me = B;
    expect(await respondToMatchInvite({ matchId: pending, accept: true })).toEqual({ error: "unavailable" });
    expect(matches[0]).toMatchObject({ status: "CANCELLED", openPairKey: null });
    connections = [{ requesterId: A, targetId: B, status: "ACCEPTED" }];
    const id = await connStarted();
    await move(B, id, 3);
    connections = [];
    expect(await move(A, id, 3)).toEqual({ error: "unavailable" });
    expect(matches.find((m) => m.id === id)).toMatchObject({ status: "FINISHED", endReason: "ENDED", winnerId: null, openPairKey: null });
  });

  it("keeps one open match per pair and game across venues, and the invite limiters and cap", async () => {
    circleMembers = new Set([A, B]);
    me = A;
    const circle = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: B })).toEqual({ error: "already_open", matchId: circle });
    matches = [];
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite");
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: B })).toEqual({ error: "rate_limited" });
    rateLimit.mockImplementation(async (name, key) => !(name === "gameMatchInvitePair" && key === `${A}:${B}`));
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: B })).toEqual({ error: "rate_limited" });
    rateLimit.mockResolvedValue(true);
    for (let i = 0; i < 10; i++) {
      matches.push({ id: `cfiller${i}`, isGroup: false, inviterId: A, inviteeId: `cother${i}`, status: "INVITED", inviteExpiresAt: new Date(Date.now() + 60_000) });
    }
    expect(await inviteToMatch({ game: "fourInARow", space: CONN, inviteeId: B })).toEqual({ error: "too_many_invites" });
    expect(matches.filter((m) => m.spaceKind === "CONNECTION")).toHaveLength(0);
  });

  it("plays again between the same two connections (the venue copied), and not once they are no longer connected", async () => {
    const prev = await connStarted();
    me = A;
    await resignMatch({ matchId: prev });
    me = B;
    const res = await playAgain({ matchId: prev });
    expect(res).toMatchObject({ error: null });
    const next = idOf(res);
    expect(matches.find((m) => m.id === next)).toMatchObject({
      spaceKind: "CONNECTION",
      circleId: null,
      collabId: null,
      inviterId: B,
      inviteeId: A,
      firstMoverId: A,
      rematchOfId: prev,
      isGroup: false,
      status: "INVITED",
    });
    // Taking up the other player's ask re-checks the connection first.
    connections = [];
    me = A;
    expect(await playAgain({ matchId: prev })).toEqual({ error: "unavailable" });
    expect(matches.find((m) => m.id === next)).toMatchObject({ status: "CANCELLED", openPairKey: null });
    // And no new play-again starts without the connection.
    expect(await playAgain({ matchId: prev })).toEqual({ error: "unavailable" });
    connections = [{ requesterId: B, targetId: A, status: "ACCEPTED" }];
    const again = idOf(await playAgain({ matchId: prev }));
    me = B;
    expect(await playAgain({ matchId: prev })).toEqual({ error: null, matchId: again });
    expect(matches.find((m) => m.id === again)).toMatchObject({ status: "ACTIVE", spaceKind: "CONNECTION" });
  });

  it("sends someone hiding their chat with the inviter only the neutral push, and respects their Game notifications switch", async () => {
    hiddenPeers[B] = [A];
    await connInvited();
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).toHaveBeenCalledTimes(2);
    matches = [];
    hiddenPushes.mockReset();
    hiddenPeers = {};
    users[B].gameNotifications = false;
    await connInvited();
    expect(notifications).toEqual([]);
    expect(hiddenPushes).not.toHaveBeenCalled();
  });
});

describe("best of three (Phase D)", () => {
  const { playAgain } = actions;
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;
  const row = (id: string) => matches.find((m) => m.id === id)!;
  const turnRows = () => notifications.filter((n) => n.type === "GAME_MATCH_TURN");
  const seriesQueries = () => matchQueries.filter((w) => Array.isArray(w.OR) && (w.OR as Record<string, unknown>[]).some((c) => "seriesId" in c));

  /** A invites B to a best of three (game 1: A inviter, B moves first). */
  async function seriesInvited(
    game: "fourInARow" | "wordTiles" = "fourInARow",
    space: { kind: "CIRCLE"; id: string } | { kind: "CONNECTION" } = { kind: "CIRCLE", id: CIRCLE },
  ) {
    me = A;
    const res = await inviteToMatch({ game, space, inviteeId: B, bestOf: 3 });
    if (res.error) throw new Error(res.error);
    return res.matchId;
  }

  async function seriesStarted(...args: Parameters<typeof seriesInvited>) {
    const id = await seriesInvited(...args);
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
    return id;
  }

  /** `winner` takes the game: the other player resigns it. */
  async function take(winner: string, matchId: string) {
    me = opponent(winner);
    const res = await resignMatch({ matchId });
    if (res.error) throw new Error(res.error);
  }

  /** A game that ends in a draw (finished, then marked DRAW as the board's rules would). */
  async function draw(matchId: string) {
    me = A;
    await resignMatch({ matchId });
    Object.assign(row(matchId), { endReason: "DRAW", winnerId: null });
  }

  const opponent = (id: string) => (id === A ? B : A);

  async function next(as: string, matchId: string) {
    me = as;
    return playAgain({ matchId });
  }

  async function view(as: string, matchId: string) {
    me = as;
    const res = await getGameMatch({ matchId });
    if (res.error) throw new Error(res.error);
    return res.match;
  }

  it("stores seriesGame 1 (and no seriesId) on a best-of-three invite, which the invitee sees before answering", async () => {
    const id = await seriesInvited();
    expect(row(id)).toMatchObject({ status: "INVITED", seriesGame: 1, seriesId: null, isGroup: false, firstMoverId: B });
    expect(createdData[0]).toMatchObject({ seriesGame: 1 });
    expect(createdData[0]).not.toHaveProperty("seriesId");
    const none = { game: 1, you: 0, them: 0, over: false, outcome: null, bestOf: 3 };
    expect((await view(B, id)).series).toEqual(none);
    expect((await view(A, id)).series).toEqual(none);
    // Accepting starts game 1 exactly as any invite.
    me = B;
    expect(await respondToMatchInvite({ matchId: id, accept: true })).toMatchObject({ error: null });
    expect(row(id)).toMatchObject({ status: "ACTIVE", seriesGame: 1, seriesId: null });
    expect((await view(B, id)).series).toEqual(none);
  });

  it("writes exactly what it wrote before for a single game (bestOf omitted or 1), and refuses any other length", async () => {
    me = A;
    const plain = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    matches = [];
    const one = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B, bestOf: 1 }));
    expect(createdData).toHaveLength(2);
    for (const data of createdData) {
      expect(data).not.toHaveProperty("seriesGame");
      expect(data).not.toHaveProperty("seriesId");
    }
    // The same keys and values, apart from the two timestamps taken at the moment of each invite.
    const timeless = (data: Row) => ({ ...data, inviteExpiresAt: null, inviterSeenAt: null });
    expect(Object.keys(createdData[1]).sort()).toEqual(Object.keys(createdData[0]).sort());
    expect(timeless(createdData[1])).toEqual(timeless(createdData[0]));
    expect(plain).not.toBe(one);
    expect(row(one)).toMatchObject({ seriesGame: null, seriesId: null });
    expect((await view(B, one)).series).toBeNull();
    // A finished single game offers the ordinary Play again, with no kind.
    me = B;
    await respondToMatchInvite({ matchId: one, accept: true });
    await take(B, one);
    expect((await view(A, one)).playAgain).toEqual({ state: "available" });
    const again = idOf(await next(A, one));
    expect(row(again)).toMatchObject({ status: "INVITED", seriesGame: null, seriesId: null });
    for (const bestOf of [2, 0, 5, "3", null]) {
      me = A;
      matches = [];
      expect(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B, bestOf } as never), String(bestOf)).toEqual({ error: "invalid" });
      expect(matches).toHaveLength(0);
    }
  });

  it("starts the Next game ACTIVE at once: the other first mover, the series' first game as seriesId, the finished game as rematchOfId", async () => {
    const g1 = await seriesStarted();
    row(g1).level = "expert";
    await take(B, g1);
    // A resignation is a game taken.
    expect((await view(B, g1)).series).toEqual({ game: 1, you: 1, them: 0, over: false, outcome: null, bestOf: 3 });
    expect((await view(A, g1)).series).toEqual({ game: 1, you: 0, them: 1, over: false, outcome: null, bestOf: 3 });
    expect((await view(A, g1)).playAgain).toEqual({ state: "available", kind: "game" });
    notifications = [];
    pushActivity.mockReset();
    published.mockReset();
    const res = await next(A, g1);
    expect(res).toMatchObject({ error: null });
    const g2 = idOf(res);
    expect(row(g2)).toMatchObject({
      gameKey: "fourInARow",
      spaceKind: "CIRCLE",
      circleId: CIRCLE,
      collabId: null,
      inviterId: A,
      inviteeId: B,
      // B moved first in game 1.
      firstMoverId: A,
      level: "expert",
      rematchOfId: g1,
      seriesId: g1,
      seriesGame: 2,
      isGroup: false,
      status: "ACTIVE",
      openPairKey: `fourInARow:${A}:${B}`,
      moves: "",
    });
    expect(row(g2).respondedAt).toBeInstanceOf(Date);
    // No invite: no invite bell row or push; A (the tapper) moves first, so B gets no turn notice either.
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(published).toHaveBeenCalledWith(
      expect.arrayContaining([
        { channel: `game-matches:${A}`, event: "changed" },
        { channel: `game-matches:${B}`, event: "changed" },
      ]),
    );
    expect(await view(A, g2)).toMatchObject({ status: "ACTIVE", you: 1, turn: "you", series: { game: 2, you: 0, them: 1, over: false, outcome: null, bestOf: 3 } });
    expect(await view(B, g2)).toMatchObject({ status: "ACTIVE", turn: "them", series: { game: 2, you: 1, them: 0, over: false, outcome: null, bestOf: 3 } });
    expect((await view(B, g1)).playAgain).toEqual({ state: "started", matchId: g2, kind: "game" });
    // Asking again, from either side or on the older game, only answers it.
    expect(await next(B, g1)).toEqual({ error: null, matchId: g2 });
    expect(await next(A, g1)).toEqual({ error: null, matchId: g2 });
    expect(matches).toHaveLength(2);
  });

  it("tells the other player it is their turn only when they move first, through the ordinary turn notice", async () => {
    const g1 = await seriesStarted();
    await take(A, g1);
    // B taps: A (the other player) moves first in game 2. A last looked at game 1 ten minutes ago, so A is pushed.
    row(g1).inviterSeenAt = new Date(Date.now() - 10 * 60_000);
    notifications = [];
    pushActivity.mockReset();
    const g2 = idOf(await next(B, g1));
    expect(row(g2)).toMatchObject({ inviterId: B, inviteeId: A, firstMoverId: A, status: "ACTIVE" });
    // "Bola started the next game of your best of three: you go first", on the turn row and in the push.
    expect(turnRows()).toEqual([expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: g2, messageData: "game_next_you_first" })]);
    expect(turnRows()[0]).not.toHaveProperty("message");
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${g2}`, NEXT_PUSH);
    expect(pushActivity).toHaveBeenCalledTimes(1);
    // An ordinary move later bumping that unread row clears the variant: A moves, then B, and A is away again.
    expect(await move(A, g2, 3)).toMatchObject({ error: null });
    row(g2).inviteeSeenAt = new Date(Date.now() - 10 * 60_000);
    pushActivity.mockReset();
    expect(await move(B, g2, 3)).toMatchObject({ error: null });
    expect(turnRows().filter((n) => n.recipientId === A)).toEqual([
      expect.objectContaining({ recipientId: A, actorId: B, gameMatchId: g2, messageData: "game_turn:fourInARow", readAt: null }),
    ]);
    expect(pushActivity.mock.calls).toEqual([[A, "GAME_MATCH_TURN", "Bola", `/games?match=${g2}`, FOUR_TURN_PUSH]]);
    // Game 3: B moves first. A taps (B is the other player): B gets the turn row, not pushed while looking.
    await take(B, g2);
    row(g2).inviterSeenAt = new Date();
    notifications = [];
    pushActivity.mockReset();
    const g3 = idOf(await next(A, g2));
    expect(row(g3)).toMatchObject({ inviterId: A, inviteeId: B, firstMoverId: B, seriesGame: 3, seriesId: g1, rematchOfId: g2 });
    expect(turnRows()).toEqual([expect.objectContaining({ recipientId: B, actorId: A, gameMatchId: g3, messageData: "game_next_you_first" })]);
    expect(pushActivity).not.toHaveBeenCalled();
  });

  it("honours the other player's Game notifications switch, and sends a hidden-chat peer only the neutral push", async () => {
    const g1 = await seriesStarted();
    await take(A, g1);
    users[A].gameNotifications = false;
    notifications = [];
    pushActivity.mockReset();
    const g2 = idOf(await next(B, g1));
    expect(row(g2).firstMoverId).toBe(A);
    expect(turnRows()).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).not.toHaveBeenCalled();
    users[A].gameNotifications = true;
    await take(B, g2);
    // A's resignation of game 2 told B on game 2's row; only game 3's notices are looked at below.
    notifications = [];
    pushActivity.mockReset();
    // Game 3: B moves first; A taps, B hides the chat with A and is away.
    hiddenPeers[B] = [A];
    // B is game 2's inviter (B tapped Next game on game 1), away from it for ten minutes.
    row(g2).inviterSeenAt = new Date(Date.now() - 10 * 60_000);
    hiddenPushes.mockReset();
    const g3 = idOf(await next(A, g2));
    expect(row(g3).firstMoverId).toBe(B);
    expect(turnRows()).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).toHaveBeenCalledTimes(2);
  });

  it("makes exactly one row for a double tap, two devices or both players at once", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    const [first, second] = await Promise.all([
      (async () => ((me = A), playAgain({ matchId: g1 })))(),
      (async () => ((me = A), playAgain({ matchId: g1 })))(),
    ]);
    expect(first).toMatchObject({ error: null });
    expect(second).toEqual(first);
    expect(uniqueRefusals).toBe(1);
    expect(matches.filter((m) => m.seriesId === g1)).toHaveLength(1);

    await take(A, idOf(first));
    uniqueRefusals = 0;
    const [fromA, fromB] = await Promise.all([
      (async () => ((me = A), playAgain({ matchId: idOf(first) })))(),
      (async () => ((me = B), playAgain({ matchId: idOf(first) })))(),
    ]);
    expect(fromA).toMatchObject({ error: null });
    expect(fromB).toEqual(fromA);
    expect(uniqueRefusals).toBe(1);
    const thirds = matches.filter((m) => m.seriesId === g1 && m.seriesGame === 3);
    expect(thirds).toHaveLength(1);
    expect(thirds[0]).toMatchObject({ status: "ACTIVE", rematchOfId: idOf(first), firstMoverId: B });
  });

  it("is over once someone has taken two: no Next game, and Play again invites to a NEW best of three", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    const g2 = idOf(await next(B, g1));
    await take(B, g2);
    expect((await view(B, g2)).series).toEqual({ game: 2, you: 2, them: 0, over: true, outcome: "you", bestOf: 3 });
    expect((await view(A, g2)).series).toEqual({ game: 2, you: 0, them: 2, over: true, outcome: "them", bestOf: 3 });
    // Game 1 shows the same, current tally.
    expect((await view(A, g1)).series).toEqual({ game: 1, you: 0, them: 2, over: true, outcome: "them", bestOf: 3 });
    expect((await view(A, g2)).playAgain).toEqual({ state: "available", kind: "series" });
    // A new best of three is an ordinary invite: its limiters apply.
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite");
    expect(await next(A, g2)).toEqual({ error: "rate_limited" });
    rateLimit.mockResolvedValue(true);
    notifications = [];
    pushActivity.mockReset();
    const fresh = idOf(await next(A, g2));
    expect(row(fresh)).toMatchObject({
      status: "INVITED",
      inviterId: A,
      inviteeId: B,
      // g2's first mover was A (B tapped Next game on g1 and A moved first), so B moves first now.
      firstMoverId: B,
      rematchOfId: g2,
      seriesGame: 1,
      seriesId: null,
    });
    expect(notifications).toEqual([expect.objectContaining({ recipientId: B, actorId: A, type: "GAME_MATCH_INVITE", gameMatchId: fresh })]);
    expect((await view(A, g2)).playAgain).toEqual({ state: "invitedByYou", matchId: fresh, kind: "series" });
    expect((await view(B, g2)).playAgain).toEqual({ state: "invitedYou", matchId: fresh, kind: "series" });
    expect((await view(B, fresh)).series).toEqual({ game: 1, you: 0, them: 0, over: false, outcome: null, bestOf: 3 });
    // Accepting it (Play again from B) starts the new best of three's first game.
    expect(await next(B, g2)).toEqual({ error: null, matchId: fresh });
    expect(row(fresh).status).toBe("ACTIVE");
    // The old series is untouched.
    expect(matches.filter((m) => m.seriesId === g1)).toHaveLength(1);
  });

  it("counts a draw for nobody, alternates the first move and ends level after five games without anyone taking two", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    const g2 = idOf(await next(A, g1));
    await draw(g2);
    expect((await view(A, g2)).series).toMatchObject({ game: 2, you: 0, them: 1, over: false });
    const g3 = idOf(await next(B, g2));
    await take(A, g3);
    const g4 = idOf(await next(A, g3));
    await draw(g4);
    const g5 = idOf(await next(B, g4));
    expect(row(g5)).toMatchObject({ seriesGame: 5, seriesId: g1, rematchOfId: g4, status: "ACTIVE" });
    expect([g1, g2, g3, g4, g5].map((id) => row(id).firstMoverId)).toEqual([B, A, B, A, B]);
    expect((await view(B, g5)).series).toEqual({ game: 5, you: 1, them: 1, over: false, outcome: null, bestOf: 3 });
    await draw(g5);
    expect((await view(A, g5)).series).toEqual({ game: 5, you: 1, them: 1, over: true, outcome: "level", bestOf: 3 });
    expect((await view(B, g5)).series).toEqual({ game: 5, you: 1, them: 1, over: true, outcome: "level", bestOf: 3 });
    expect((await view(B, g5)).playAgain).toEqual({ state: "available", kind: "series" });
    // No sixth game: Play again is a new best of three.
    const fresh = idOf(await next(B, g5));
    expect(row(fresh)).toMatchObject({ status: "INVITED", seriesGame: 1, seriesId: null, rematchOfId: g5, firstMoverId: A });
    expect(matches.filter((m) => m.seriesId === g1)).toHaveLength(4);
  });

  it("ends early, with no result, when a game in it is abandoned or ends, or no Next game starts within a week", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    const g2 = idOf(await next(A, g1));
    for (const endReason of ["ABANDONED", "ENDED"] as const) {
      Object.assign(row(g2), { status: "FINISHED", endReason, winnerId: null, openPairKey: null, finishedAt: new Date() });
      expect((await view(A, g2)).series, endReason).toEqual({ game: 2, you: 0, them: 1, over: true, outcome: "ended", bestOf: 3 });
      expect((await view(A, g1)).series, endReason).toMatchObject({ over: true, outcome: "ended" });
      // That game has no Play again; game 1's next game stands, so it is only answered.
      expect((await view(A, g2)).playAgain, endReason).toBeNull();
      expect(await next(A, g2), endReason).toEqual({ error: "unavailable" });
      expect(await next(A, g1), endReason).toEqual({ error: null, matchId: g2 });
    }

    // A week after a game finished with nobody starting the next one: ended, and Play again starts a new best of three.
    matches = [];
    const { MATCH_IDLE_TTL_MS } = await import("@/lib/games/matches");
    const h1 = await seriesStarted();
    await take(A, h1);
    row(h1).finishedAt = new Date(Date.now() - MATCH_IDLE_TTL_MS + 60_000);
    expect((await view(B, h1)).series).toMatchObject({ over: false, outcome: null });
    expect((await view(B, h1)).playAgain).toEqual({ state: "available", kind: "game" });
    row(h1).finishedAt = new Date(Date.now() - MATCH_IDLE_TTL_MS);
    expect((await view(B, h1)).series).toEqual({ game: 1, you: 0, them: 1, over: true, outcome: "ended", bestOf: 3 });
    expect((await view(B, h1)).playAgain).toEqual({ state: "available", kind: "series" });
    const fresh = idOf(await next(B, h1));
    expect(row(fresh)).toMatchObject({ status: "INVITED", seriesGame: 1, seriesId: null, rematchOfId: h1 });
  });

  it("refuses a non-player, a blocked pair, a locked hidden-chat peer and a pair that can no longer play there, writing nothing", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    notifications = [];
    expect(await next(C, g1)).toEqual({ error: "not_found" });
    blocks.add(`${B}|${A}`);
    expect(await next(A, g1)).toEqual({ error: "not_found" });
    expect(await next(B, g1)).toEqual({ error: "not_found" });
    blocks.clear();
    hiddenPeers[A] = [B];
    expect(await next(A, g1)).toEqual({ error: "hidden_locked" });
    hiddenPeers = {};
    circleMembers.delete(B);
    expect(await next(A, g1)).toEqual({ error: "unavailable" });
    circleMembers.add(B);
    users[B].status = "SUSPENDED";
    expect(await next(A, g1)).toEqual({ error: "unavailable" });
    users[B] = { ...verified("Bola"), emailVerified: null };
    expect(await next(A, g1)).toEqual({ error: "unavailable" });
    users[B] = verified("Bola");
    expect(matches).toHaveLength(1);
    expect(notifications).toHaveLength(0);
    expect(await next(A, g1)).toMatchObject({ error: null });
    expect(matches).toHaveLength(2);
  });

  it("answers already_open, with its id, when the pair has another open game of this game", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    me = B;
    const openId = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: A }));
    expect(await next(A, g1)).toEqual({ error: "already_open", matchId: openId });
    expect(matches.filter((m) => m.seriesId === g1)).toHaveLength(0);
  });

  it("charges only the manage limiter: no invite limiter or open-invite cap stops a Next game", async () => {
    const g1 = await seriesStarted();
    await take(B, g1);
    rateLimit.mockImplementation(async (name) => name !== "gameMatchManage");
    expect(await next(A, g1)).toEqual({ error: "rate_limited" });
    expect(matches).toHaveLength(1);
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvite" && name !== "gameMatchInvitePair");
    for (let i = 0; i < 10; i++) {
      matches.push({ id: `cfiller${i}`, isGroup: false, inviterId: A, inviteeId: `cother${i}`, status: "INVITED", inviteExpiresAt: new Date(Date.now() + 60_000) });
    }
    rateLimit.mockClear();
    expect(await next(A, g1)).toMatchObject({ error: null });
    expect(rateLimit).toHaveBeenCalledWith("gameMatchManage", A);
    expect(rateLimit).not.toHaveBeenCalledWith("gameMatchInvite", A);
    expect(rateLimit).not.toHaveBeenCalledWith("gameMatchInvitePair", `${A}:${B}`);
    expect(matches.filter((m) => m.seriesId === g1)).toHaveLength(1);
  });

  it("deals each Word Tiles game of a best of three from a new secret", async () => {
    const g1 = await seriesStarted("wordTiles");
    await take(A, g1);
    const g2 = idOf(await next(A, g1));
    expect(row(g2)).toMatchObject({ gameKey: "wordTiles", status: "ACTIVE", seriesGame: 2, seriesId: g1, firstMoverId: A });
    expect(row(g2).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(row(g2).secretSeed).not.toBe(row(g1).secretSeed);
    expect(await view(A, g2)).toMatchObject({ you: 1, turn: "you", wordTiles: { bagCount: 86 }, series: { game: 2, you: 1, them: 0 } });
  });

  it("plays a best of three between connections, and stops when the connection is gone", async () => {
    circleMembers = new Set();
    collabMembers = new Set();
    connections = [{ requesterId: B, targetId: A, status: "ACCEPTED" }];
    const g1 = await seriesStarted("fourInARow", { kind: "CONNECTION" });
    expect(row(g1)).toMatchObject({ spaceKind: "CONNECTION", circleId: null, collabId: null, seriesGame: 1 });
    await take(B, g1);
    const g2 = idOf(await next(A, g1));
    expect(row(g2)).toMatchObject({ spaceKind: "CONNECTION", circleId: null, collabId: null, status: "ACTIVE", seriesGame: 2, seriesId: g1 });
    expect((await view(B, g2)).space).toEqual({ kind: "CONNECTION", id: null, name: null });
    await take(B, g2);
    connections = [];
    expect(await next(A, g2)).toEqual({ error: "unavailable" });
    expect(matches).toHaveLength(2);
  });

  it("works out a list's series in one batched query, with an exact select, and none when the list has no series", async () => {
    const s1 = await seriesStarted();
    await take(B, s1);
    const s2 = idOf(await next(A, s1));
    me = A;
    const chessSeries = idOf(await inviteToMatch({ game: "chess", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B, bestOf: 3 }));
    me = A;
    const single = idOf(await inviteToMatch({ game: "ticTacToe", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    matchQueries.length = 0;
    me = A;
    const list = await getGameMatches();
    expect(list.error).toBeNull();
    const views = (list as { matches: Array<{ id: string; series: unknown }> }).matches;
    expect(views.find((v) => v.id === s1)!.series).toEqual({ game: 1, you: 0, them: 1, over: false, outcome: null, bestOf: 3 });
    expect(views.find((v) => v.id === s2)!.series).toEqual({ game: 2, you: 0, them: 1, over: false, outcome: null, bestOf: 3 });
    expect(views.find((v) => v.id === chessSeries)!.series).toEqual({ game: 1, you: 0, them: 0, over: false, outcome: null, bestOf: 3 });
    expect(views.find((v) => v.id === single)!.series).toBeNull();
    expect(seriesQueries()).toHaveLength(1);
    expect(seriesQueries()[0]).toMatchObject({ isGroup: false });
    const roots = (seriesQueries()[0].OR as Array<{ id?: { in: string[] }; seriesId?: { in: string[] } }>).flatMap((c) => c.id?.in ?? c.seriesId?.in ?? []);
    expect(new Set(roots)).toEqual(new Set([s1, chessSeries]));
    // Nothing in a series: no lookup at all.
    matches = matches.filter((m) => m.seriesGame == null);
    matchQueries.length = 0;
    await getGameMatches();
    expect(seriesQueries()).toHaveLength(0);
  });
});

describe("Tic-Tac-Toe levels (Phase E)", () => {
  const { playAgain } = actions;
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;
  const row = (id: string) => matches.find((m) => m.id === id)!;
  const circle = { kind: "CIRCLE" as const, id: CIRCLE };
  type Level = "beginner" | "intermediate" | "expert";

  async function tttInvited(level?: Level, bestOf?: 1 | 3) {
    me = A;
    const res = await inviteToMatch({ game: "ticTacToe", space: circle, inviteeId: B, ...(level ? { level } : {}), ...(bestOf ? { bestOf } : {}) });
    if (res.error) throw new Error(res.error);
    return res.matchId;
  }

  async function tttStarted(level?: Level, bestOf?: 1 | 3) {
    const id = await tttInvited(level, bestOf);
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
    return id;
  }

  async function mark(as: string, matchId: string, square: string, level?: Level | null) {
    me = as;
    return playMatchMove({ matchId, move: square, expectedMoveCount: row(matchId).moveCount as number, ...(level ? { level } : {}) });
  }

  async function view(as: string, matchId: string) {
    me = as;
    const res = await getGameMatch({ matchId });
    if (res.error) throw new Error(res.error);
    return res.match;
  }

  it("stores the level the inviter chose, which the invitee sees before answering (the view, the list) and in the game", async () => {
    for (const level of ["beginner", "intermediate", "expert"] as const) {
      matches = [];
      createdData.length = 0;
      const id = await tttInvited(level);
      expect(createdData[0]).toMatchObject({ gameKey: "ticTacToe", level });
      expect(row(id)).toMatchObject({ status: "INVITED", level, firstMoverId: B });
      expect(await view(B, id)).toMatchObject({ status: "INVITED", youInvited: false, level });
      me = B;
      const list = await getGameMatches({ game: "ticTacToe" });
      expect(list).toMatchObject({ error: null, matches: [expect.objectContaining({ id, level, status: "INVITED" })] });
      expect(await respondToMatchInvite({ matchId: id, accept: true })).toMatchObject({ error: null, match: { status: "ACTIVE", level } });
    }
  });

  it("writes exactly what it wrote before for a Tic-Tac-Toe invite without a level: the 5 x 5 board, as every older tab invites", async () => {
    const id = await tttStarted();
    expect(createdData[0]).not.toHaveProperty("level");
    expect(row(id).level).toBeNull();
    expect((await view(B, id)).level).toBeNull();
    // Old rows: any move as today, with or without a level sent, on the 5 x 5 board.
    expect(await mark(B, id, "y")).toMatchObject({ error: null, match: { moves: "y", level: null } });
    expect(await mark(A, id, "a", "beginner")).toMatchObject({ error: null, match: { moves: "ya" } });
    expect(await mark(B, id, "m", "expert")).toMatchObject({ error: null, match: { moves: "yam" } });
  });

  it("refuses a level for any other game and any value that isn't a level, writing nothing", async () => {
    me = A;
    for (const game of ["fourInARow", "chess", "pool", "snooker", "wordTiles"] as const) {
      for (const level of ["beginner", "intermediate", "expert"] as const) {
        expect(await inviteToMatch({ game, space: circle, inviteeId: B, level } as never), `${game} ${level}`).toEqual({ error: "invalid" });
      }
    }
    for (const level of ["Expert", "master", "", 3, null]) {
      expect(await inviteToMatch({ game: "ticTacToe", space: circle, inviteeId: B, level } as never), String(level)).toEqual({ error: "invalid" });
    }
    expect(matches).toHaveLength(0);
    expect(notifications).toHaveLength(0);
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("answers stale and records nothing when a move on a 3 x 3 or 4 x 4 match doesn't send its level (a tab from before levels)", async () => {
    const mid = await tttStarted("intermediate");
    published.mockReset();
    const midBefore = { ...row(mid) };
    for (const sent of [undefined, "beginner", "expert"] as const) expect(await mark(B, mid, "a", sent), String(sent)).toEqual({ error: "stale" });
    expect(row(mid)).toEqual(midBefore);
    expect(published).not.toHaveBeenCalled();
    matches = [];
    const id = await tttStarted("beginner");
    notifications = [];
    pushActivity.mockReset();
    published.mockReset();
    const before = { ...row(id) };
    for (const sent of [undefined, "intermediate", "expert"] as const) {
      expect(await mark(B, id, "a", sent), String(sent)).toEqual({ error: "stale" });
    }
    expect(row(id)).toEqual(before);
    expect(notifications).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(published).not.toHaveBeenCalled();
    // The current screen sends its level: the move is taken on the 3 x 3 board.
    expect(await mark(B, id, "a", "beginner")).toMatchObject({ error: null, match: { moves: "a", moveCount: 1, turn: "them", level: "beginner" } });
    expect(notifications).toEqual([expect.objectContaining({ recipientId: A, actorId: B, type: "GAME_MATCH_TURN", gameMatchId: id })]);
    // Off this board (j is the tenth square) is illegal, not stale.
    expect(await mark(A, id, "j", "beginner")).toEqual({ error: "illegal_move" });
    expect(await mark(A, id, "d", "beginner")).toMatchObject({ error: null });
    expect(await mark(B, id, "b", "beginner")).toMatchObject({ error: null });
    expect(await mark(A, id, "e", "beginner")).toMatchObject({ error: null });
    // Three in a row ends a Beginner game (the same squares would go on on 5 x 5).
    const won = await mark(B, id, "c", "beginner");
    expect(won).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "FOUR_IN_A_ROW", winner: "you" }, level: "beginner" } });
    expect(row(id)).toMatchObject({ status: "FINISHED", winnerId: B, endReason: "FOUR_IN_A_ROW", moves: "adbec", openPairKey: null });
    // A tab from before levels gets stale even on a finished match, never "finished" on the wrong board.
    expect(await mark(A, id, "f")).toEqual({ error: "stale" });
  });

  it("takes any move on an Expert match, with or without the level sent: the 5 x 5 board an old tab draws, as before", async () => {
    const id = await tttStarted("expert");
    expect(row(id).level).toBe("expert");
    notifications = [];
    // An old tab sends no level; the new screen sends "expert"; a wrong echo still names the same 5 x 5 square.
    expect(await mark(B, id, "y")).toMatchObject({ error: null, match: { moves: "y", level: "expert" } });
    expect(notifications).toEqual([expect.objectContaining({ recipientId: A, actorId: B, type: "GAME_MATCH_TURN", gameMatchId: id })]);
    expect(await mark(A, id, "a", "expert")).toMatchObject({ error: null, match: { moves: "ya" } });
    expect(await mark(B, id, "m", "beginner")).toMatchObject({ error: null, match: { moves: "yam" } });
    expect(await mark(A, id, "b")).toMatchObject({ error: null, match: { moves: "yamb", turn: "them" } });
  });

  it("plays Intermediate on 4 x 4, three in a row, and Expert on 5 x 5, four in a row", async () => {
    const mid = await tttStarted("intermediate");
    for (const [as, sq] of [[B, "a"], [A, "e"], [B, "b"], [A, "f"]] as const) expect(await mark(as, mid, sq, "intermediate")).toMatchObject({ error: null });
    expect(await mark(B, mid, "q", "intermediate")).toEqual({ error: "illegal_move" });
    expect(await mark(B, mid, "c", "intermediate")).toMatchObject({ error: null, match: { status: "FINISHED", result: { winner: "you" } } });

    matches = [];
    const exp = await tttStarted("expert");
    for (const [as, sq] of [[B, "a"], [A, "f"], [B, "b"], [A, "g"], [B, "c"], [A, "h"]] as const) {
      expect(await mark(as, exp, sq, "expert")).toMatchObject({ error: null, match: { status: "ACTIVE" } });
    }
    expect(await mark(B, exp, "d", "expert")).toMatchObject({ error: null, match: { status: "FINISHED", result: { endReason: "FOUR_IN_A_ROW", winner: "you" } } });
  });

  it("keeps the level for Play again, whose board is the same; the first move alternates", async () => {
    const prev = await tttStarted("beginner");
    me = A;
    await resignMatch({ matchId: prev });
    const again = idOf(await playAgain({ matchId: prev }));
    expect(row(again)).toMatchObject({ status: "INVITED", level: "beginner", rematchOfId: prev, inviterId: A, inviteeId: B, firstMoverId: A, seriesGame: null });
    expect((await view(B, again)).level).toBe("beginner");
    me = B;
    await respondToMatchInvite({ matchId: again, accept: true });
    expect(await mark(A, again, "a")).toEqual({ error: "stale" });
    expect(await mark(A, again, "j", "beginner")).toEqual({ error: "illegal_move" });
    expect(await mark(A, again, "e", "beginner")).toMatchObject({ error: null, match: { moves: "e", level: "beginner" } });
    // A legacy game's Play again stays without a level (5 x 5).
    matches = [];
    const legacy = await tttStarted();
    me = B;
    await resignMatch({ matchId: legacy });
    const legacyAgain = idOf(await playAgain({ matchId: legacy }));
    expect(row(legacyAgain).level).toBeNull();
  });

  it("keeps the level for every Next game of a best of three, the first move alternating game by game", async () => {
    const g1 = await tttStarted("intermediate", 3);
    expect(row(g1)).toMatchObject({ seriesGame: 1, level: "intermediate", firstMoverId: B });
    me = A;
    await resignMatch({ matchId: g1 });
    const g2 = idOf(await playAgain({ matchId: g1 }));
    expect(row(g2)).toMatchObject({ status: "ACTIVE", seriesGame: 2, seriesId: g1, level: "intermediate", firstMoverId: A });
    expect(await view(B, g2)).toMatchObject({ level: "intermediate", turn: "them", series: { game: 2, you: 1, them: 0 } });
    expect(await mark(A, g2, "p")).toEqual({ error: "stale" });
    expect(await mark(A, g2, "p", "intermediate")).toMatchObject({ error: null, match: { moves: "p" } });
    // B resigns game 2: one each, so game 3 is a Next game too.
    me = B;
    await resignMatch({ matchId: g2 });
    const g3 = idOf(await playAgain({ matchId: g2 }));
    expect(row(g3)).toMatchObject({ status: "ACTIVE", seriesGame: 3, seriesId: g1, level: "intermediate", firstMoverId: B });
    // Once the series is over, Play again invites to a new best of three at the same level.
    me = A;
    await resignMatch({ matchId: g3 });
    const fresh = idOf(await playAgain({ matchId: g3 }));
    expect(row(fresh)).toMatchObject({ status: "INVITED", seriesGame: 1, seriesId: null, level: "intermediate" });
  });

  it("notifies exactly as any match: the invite row and push, then turn rows; the level changes none of it", async () => {
    const id = await tttInvited("beginner");
    expect(notifications).toEqual([expect.objectContaining({ recipientId: B, actorId: A, type: "GAME_MATCH_INVITE", gameMatchId: id })]);
    expect(pushActivity).toHaveBeenCalledWith(B, "GAME_MATCH_INVITE", "Amara", `/games?match=${id}`);
    me = B;
    await respondToMatchInvite({ matchId: id, accept: true });
    notifications = [];
    pushActivity.mockReset();
    // A isn't looking at the game, so the turn is pushed too.
    row(id).inviterSeenAt = new Date(Date.now() - 120_000);
    expect(await mark(B, id, "e", "beginner")).toMatchObject({ error: null });
    expect(notifications).toEqual([
      expect.objectContaining({ recipientId: A, actorId: B, type: "GAME_MATCH_TURN", gameMatchId: id, messageData: "game_turn:ticTacToe" }),
    ]);
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`, TTT_TURN_PUSH);
  });
});

describe("bowling matches (Bowling online: the server releases every throw)", () => {
  const { playAgain } = actions;
  // The computer's strike line (strikes a full rack when thrown exactly), a ball straight into the gutter (whatever the
  // wobble), and a straight ball at the head pin (always knocks some down).
  const STRIKE = "x150a46p72h-2";
  const GUTTER = "x400a600p50h3";
  const CENTRE = "x0a0p60h0";
  const row = (id: string) => matches.find((m) => m.id === id)!;
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;
  const turnRows = (to: string) => notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === to);
  const turnPushes = () => pushActivity.mock.calls.filter((c) => c[1] === "GAME_MATCH_TURN");
  const AWAY = () => new Date(Date.now() - 10 * 60_000);

  async function bwInvited(space: { kind: "CIRCLE"; id: string } | { kind: "CONNECTION" } = { kind: "CIRCLE", id: CIRCLE }, bestOf?: 1 | 3) {
    me = A;
    const res = await inviteToMatch({ game: "bowling", space, inviteeId: B, ...(bestOf ? { bestOf } : {}) });
    if (res.error) throw new Error(res.error);
    return res.matchId;
  }
  async function bwStarted(...args: Parameters<typeof bwInvited>) {
    const id = await bwInvited(...args);
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
    return id;
  }
  async function bwView(as: string, id: string) {
    me = as;
    const res = await getGameMatch({ matchId: id });
    if (res.error) throw new Error(res.error);
    return res.match;
  }
  async function bwThrow(as: string, id: string, token: string) {
    me = as;
    return playMatchMove({ matchId: id, move: token, expectedMoveCount: row(id).moveCount as number });
  }
  /** Plays to the end, each player throwing `pick(player)`; both players kept "away" so every notice is pushed. */
  async function playOut(id: string, pick: (as: string) => string) {
    for (let guard = 0; guard < 50 && row(id).status === "ACTIVE"; guard++) {
      Object.assign(row(id), { inviterSeenAt: AWAY(), inviteeSeenAt: AWAY() });
      const v = await bwView(B, id);
      Object.assign(row(id), { inviterSeenAt: AWAY(), inviteeSeenAt: AWAY() });
      const as = v.turn === "you" ? B : A;
      const res = await bwThrow(as, id, pick(as));
      if (res.error) throw new Error(res.error);
    }
  }

  it("creates every match with its own new server-only secret, which no view, list or answer ever carries", async () => {
    const id = await bwStarted();
    const secret = row(id).secretSeed as string;
    expect(secret).toMatch(/^[0-9a-f]{64}$/);
    expect(createdData[0]).toMatchObject({ gameKey: "bowling", secretSeed: secret, firstMoverId: B });
    const thrown = await bwThrow(B, id, CENTRE);
    const answers = [thrown, await bwView(A, id), await bwView(B, id), await getGameMatches({ game: "bowling" }), await getGameMatches()];
    for (const a of answers) {
      const json = JSON.stringify(a);
      expect(json).not.toContain(secret);
      expect(json).not.toMatch(/secretSeed|cacheKey|wobble/);
    }
    // The stored moves are the aimed token only; the view adds what the server released.
    expect(row(id).moves).toBe(CENTRE);
    const v = await bwView(A, id);
    expect(v).toMatchObject({ game: "bowling", you: 2, moves: CENTRE, moveCount: 1, level: null });
    expect(v.bowling!.throws).toEqual([expect.objectContaining({ player: 1, aimed: { x: 0, a: 0, p: 60, h: 0 }, before: 1023 })]);
    // Another match: another secret.
    me = A;
    await resignMatch({ matchId: id });
    const second = await bwInvited();
    expect(row(second).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(row(second).secretSeed).not.toBe(secret);
    // Every other new match still has none (Four in a Row here).
    me = A;
    const four = await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B });
    expect(row(idOf(four)).secretSeed).toBeUndefined();
  });

  it("lets the invitee bowl first and keep the turn for the whole frame; the other player is refused; a notice only on the hand-over", async () => {
    const id = await bwStarted();
    row(id).inviterSeenAt = AWAY();
    notifications = [];
    pushActivity.mockReset();
    published.mockReset();
    expect(await bwThrow(A, id, GUTTER)).toEqual({ error: "not_your_turn" });
    // Ball 1 of B's frame: B keeps the turn, A hears nothing (the board is still signalled, to show the ball live).
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null, match: { turn: "you", moveCount: 1 } });
    expect(turnRows(A)).toHaveLength(0);
    expect(turnPushes()).toHaveLength(0);
    expect(published).toHaveBeenCalled();
    expect(await bwThrow(A, id, GUTTER)).toEqual({ error: "not_your_turn" });
    // Ball 2: the frame is done, the turn passes, A is told (pushed: A is away).
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null, match: { turn: "them", moveCount: 2 } });
    expect(turnRows(A)).toEqual([expect.objectContaining({ actorId: B, gameMatchId: id, messageData: "game_turn:bowling" })]);
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${id}`, BOWLING_TURN_PUSH);
    expect(turnPushes()).toHaveLength(1);
    expect(await bwThrow(B, id, GUTTER)).toEqual({ error: "not_your_turn" });
    // A's first ball: no notice to B until A's frame ends (B is looking anyway, so never pushed).
    expect(await bwThrow(A, id, GUTTER)).toMatchObject({ error: null });
    expect(turnRows(B)).toHaveLength(0);
    expect(await bwThrow(A, id, GUTTER)).toMatchObject({ error: null });
    expect(turnRows(B)).toHaveLength(1);
    expect(turnPushes()).toHaveLength(1);
  });

  it("writes a double-tapped or stale throw once (stale), and refuses the wrong kind of move, a bad token and a level", async () => {
    const id = await bwStarted();
    me = B;
    expect(await playMatchMove({ matchId: id, move: GUTTER, expectedMoveCount: 0 })).toMatchObject({ error: null });
    expect(await playMatchMove({ matchId: id, move: GUTTER, expectedMoveCount: 0 })).toEqual({ error: "stale" });
    expect(row(id)).toMatchObject({ moves: GUTTER, moveCount: 1 });
    for (const wrong of ["e2e4", "a17950p62s0f-1", "P77C78A", "-", "a", "x999a0p50h0"]) {
      expect(await playMatchMove({ matchId: id, move: wrong, expectedMoveCount: 1 }), wrong).toEqual({ error: "illegal_move" });
    }
    expect(await playMatchMove({ matchId: id, column: 3, expectedMoveCount: 1 })).toEqual({ error: "illegal_move" });
    for (const malformed of ["x0a0p0h0", "x-0a0p50h0", "x0a0p50h4", "x0a0p50h0 x0a0p50h0", `x${"1".repeat(30)}`]) {
      expect(await playMatchMove({ matchId: id, move: malformed, expectedMoveCount: 1 }), malformed).toEqual({ error: "invalid" });
    }
    expect(row(id)).toMatchObject({ moves: GUTTER, moveCount: 1 });
    // A throw is no move in another game, and a Bowling invite takes no level.
    me = A;
    const four = idOf(await inviteToMatch({ game: "fourInARow", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: B }));
    me = B;
    await respondToMatchInvite({ matchId: four, accept: true });
    expect(await playMatchMove({ matchId: four, move: GUTTER, expectedMoveCount: 0 })).toEqual({ error: "illegal_move" });
    me = A;
    expect(await inviteToMatch({ game: "bowling", space: { kind: "CIRCLE", id: CIRCLE }, inviteeId: C, level: "expert" })).toEqual({ error: "invalid" });
    // Non-players don't exist for it.
    me = C;
    expect(await playMatchMove({ matchId: id, move: GUTTER, expectedMoveCount: 1 })).toEqual({ error: "not_found" });
  });

  it("plays a whole game: the higher total takes it (FINAL_TALLY), notices only on hand-overs and the end, nothing after", async () => {
    const id = await bwStarted();
    notifications = [];
    pushActivity.mockReset();
    await playOut(id, (as) => (as === B ? CENTRE : GUTTER));
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "FINAL_TALLY", winnerId: B, openPairKey: null });
    const end = await bwView(B, id);
    expect(end.result).toEqual({ endReason: "FINAL_TALLY", winner: "you" });
    expect((await bwView(A, id)).result).toEqual({ endReason: "FINAL_TALLY", winner: "them" });
    const sheets = end.bowling!.sheets;
    expect(sheets[0].total).toBeGreaterThan(0);
    expect(sheets[1].total).toBe(0);
    expect(sheets.every((s) => s.complete)).toBe(true);
    // Exactly one push per hand-over plus one at the end (both kept away, so every notice is pushed).
    const throws = end.bowling!.throws;
    const handOvers = throws.filter((t, i) => i === throws.length - 1 || throws[i + 1].player !== t.player).length;
    expect(turnPushes()).toHaveLength(handOvers);
    expect(handOvers).toBeLessThan(throws.length);
    expect(await bwThrow(B, id, CENTRE)).toEqual({ error: "finished" });
    expect(await bwThrow(A, id, CENTRE)).toEqual({ error: "finished" });
    rateLimit.mockResolvedValue(false);
    expect(await bwThrow(A, id, CENTRE)).toEqual({ error: "rate_limited" });
  });

  it("calls equal totals a draw (no roll-off)", async () => {
    const id = await bwStarted();
    await playOut(id, () => GUTTER);
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "DRAW", winnerId: null, moveCount: 40 });
    expect((await bwView(A, id)).result).toEqual({ endReason: "DRAW", winner: null });
  });

  it("lapses per throw like any match: a week without a throw ends it with no result, each throw restarts the week", async () => {
    const id = await bwStarted();
    const DAY = 24 * 60 * 60 * 1000;
    row(id).respondedAt = new Date(Date.now() - 6 * DAY);
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null });
    expect(Date.now() - (row(id).lastMoveAt as Date).getTime()).toBeLessThan(5000);
    row(id).lastMoveAt = new Date(Date.now() - 6 * DAY);
    expect(await bwView(A, id)).toMatchObject({ status: "ACTIVE" });
    // Mid-frame (B still has ball 2) counts the same: a week since the last throw.
    row(id).lastMoveAt = new Date(Date.now() - 7 * DAY - 1000);
    expect(await bwView(A, id)).toMatchObject({ status: "FINISHED", result: { endReason: "ABANDONED", winner: null } });
    expect(await bwThrow(B, id, GUTTER)).toEqual({ error: "finished" });
  });

  it("Play again: a new secret, the same venue, the first move alternating (the old inviter bowls first)", async () => {
    const id = await bwStarted();
    me = A;
    await resignMatch({ matchId: id });
    const again = idOf(await playAgain({ matchId: id }));
    expect(row(again)).toMatchObject({ gameKey: "bowling", status: "INVITED", inviterId: A, inviteeId: B, firstMoverId: A, rematchOfId: id, circleId: CIRCLE });
    expect(row(again).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(row(again).secretSeed).not.toBe(row(id).secretSeed);
    row(again).inviterSeenAt = AWAY();
    pushActivity.mockReset();
    me = B;
    expect(await respondToMatchInvite({ matchId: again, accept: true })).toMatchObject({ error: null, match: { you: 2, turn: "them" } });
    // A is told it's their go ("accepted your game invite: you go first"), then bowls the whole first frame.
    expect(pushActivity).toHaveBeenCalledWith(A, "GAME_MATCH_TURN", "Bola", `/games?match=${again}`, ACCEPTED_PUSH);
    expect(await bwThrow(B, again, GUTTER)).toEqual({ error: "not_your_turn" });
    expect(await bwThrow(A, again, GUTTER)).toMatchObject({ error: null, match: { you: 1, turn: "you" } });
    expect((await bwView(A, again)).bowling!.throws[0].player).toBe(1);
  });

  it("best of three: each Next game starts at once with a new secret, the first move alternating; the series counts games taken", async () => {
    const g1 = await bwStarted({ kind: "CIRCLE", id: CIRCLE }, 3);
    expect(row(g1)).toMatchObject({ seriesGame: 1, seriesId: null });
    await playOut(g1, (as) => (as === B ? CENTRE : GUTTER));
    expect(row(g1)).toMatchObject({ endReason: "FINAL_TALLY", winnerId: B });
    me = A;
    const g2 = idOf(await playAgain({ matchId: g1 }));
    expect(row(g2)).toMatchObject({ gameKey: "bowling", status: "ACTIVE", seriesGame: 2, seriesId: g1, firstMoverId: A, rematchOfId: g1 });
    expect(row(g2).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(row(g2).secretSeed).not.toBe(row(g1).secretSeed);
    expect(await bwView(A, g2)).toMatchObject({ you: 1, turn: "you", series: { game: 2, you: 0, them: 1, over: false } });
    await playOut(g2, () => GUTTER);
    expect(row(g2)).toMatchObject({ endReason: "DRAW" });
    me = B;
    const g3 = idOf(await playAgain({ matchId: g2 }));
    expect(row(g3)).toMatchObject({ status: "ACTIVE", seriesGame: 3, firstMoverId: B });
    expect(new Set([row(g1).secretSeed, row(g2).secretSeed, row(g3).secretSeed]).size).toBe(3);
  });

  it("plays between connections (no Circle or Collab), and ends with no result once the connection is gone", async () => {
    circleMembers = new Set();
    collabMembers = new Set();
    connections = [{ requesterId: B, targetId: A, status: "ACCEPTED" }];
    const id = await bwStarted({ kind: "CONNECTION" });
    expect(row(id)).toMatchObject({ spaceKind: "CONNECTION", circleId: null, collabId: null, gameKey: "bowling" });
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null, match: { space: { kind: "CONNECTION", id: null, name: null } } });
    connections = [];
    expect(await bwThrow(B, id, GUTTER)).toEqual({ error: "unavailable" });
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "ENDED", moveCount: 1 });
  });

  it("sends a hidden-chat peer only the neutral push on a hand-over (none mid-frame), and honours the Game notifications switch", async () => {
    const id = await bwStarted();
    hiddenPeers = { [A]: [B] };
    row(id).inviterSeenAt = AWAY();
    notifications = [];
    hiddenPushes.mockReset();
    pushActivity.mockReset();
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null });
    expect(hiddenPushes).not.toHaveBeenCalled();
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null });
    expect(hiddenPushes).toHaveBeenCalled();
    expect(turnRows(A)).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    // Game notifications off: nothing at all on B's next hand-over.
    hiddenPeers = {};
    users[B].gameNotifications = false;
    hiddenPushes.mockReset();
    row(id).inviteeSeenAt = AWAY();
    expect(await bwThrow(A, id, GUTTER)).toMatchObject({ error: null });
    expect(await bwThrow(A, id, GUTTER)).toMatchObject({ error: null });
    expect(turnRows(B)).toHaveLength(0);
    expect(pushActivity).not.toHaveBeenCalled();
    expect(hiddenPushes).not.toHaveBeenCalled();
  });

  it("can be resigned, and refuses a strike line out of turn exactly like any other throw", async () => {
    const id = await bwStarted();
    expect(await bwThrow(A, id, STRIKE)).toEqual({ error: "not_your_turn" });
    me = B;
    expect(await resignMatch({ matchId: id })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    expect(row(id)).toMatchObject({ status: "FINISHED", winnerId: A });
  });

  it("tells the other player of a resignation (also mid-frame, out of turn), worded for Bowling, once", async () => {
    const id = await bwStarted();
    expect(await bwThrow(B, id, GUTTER)).toMatchObject({ error: null });
    Object.assign(row(id), { inviterSeenAt: AWAY(), inviteeSeenAt: AWAY() });
    notifications = [];
    pushActivity.mockReset();
    // B is mid-frame; A resigns anyway (resign is allowed at any time, as before).
    me = A;
    expect(await resignMatch({ matchId: id })).toMatchObject({ error: null, match: { result: { endReason: "RESIGNED", winner: "them" } } });
    expect(turnRows(B)).toEqual([expect.objectContaining({ actorId: A, gameMatchId: id, messageData: "game_over:bowling:resigned" })]);
    expect(turnRows(A)).toEqual([]);
    expect(turnPushes()).toEqual([
      [
        B,
        "GAME_MATCH_TURN",
        "Amara",
        `/games?match=${id}`,
        { body: "resigned your game of Bowling: it's yours", bodyFr: "A abandonné votre partie de bowling : elle est à vous" },
      ],
    ]);
    expect(await resignMatch({ matchId: id })).toEqual({ error: "finished" });
    expect(turnPushes()).toHaveLength(1);
  });
});

describe("bowling Quick game (Bowling online: three throws each, the pins added up)", () => {
  const { playAgain } = actions;
  const STRIKE = "x150a46p72h-2";
  const GUTTER = "x400a600p50h3";
  const CENTRE = "x0a0p60h0";
  const QUICK_TURN_PUSH = {
    body: "took a throw in your quick game of Bowling",
    bodyFr: "A lancé une boule dans votre partie rapide de bowling",
  };
  const row = (id: string) => matches.find((m) => m.id === id)!;
  const idOf = (res: unknown) => (res as { matchId: string }).matchId;
  const turnPushes = () => pushActivity.mock.calls.filter((c) => c[1] === "GAME_MATCH_TURN");
  const AWAY = () => new Date(Date.now() - 10 * 60_000);
  const circle = { kind: "CIRCLE" as const, id: CIRCLE };

  async function quickInvited() {
    me = A;
    const res = await inviteToMatch({ game: "bowling", space: circle, inviteeId: B, format: "quick" });
    if (res.error) throw new Error(res.error);
    return res.matchId;
  }
  async function quickStarted() {
    const id = await quickInvited();
    me = B;
    const res = await respondToMatchInvite({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
    return id;
  }
  async function view(as: string, id: string) {
    me = as;
    const res = await getGameMatch({ matchId: id });
    if (res.error) throw new Error(res.error);
    return res.match;
  }
  async function bowl(as: string, id: string, token: string) {
    me = as;
    return playMatchMove({ matchId: id, move: token, expectedMoveCount: row(id).moveCount as number });
  }
  /** Plays to the end, each player throwing `pick(player)`, both kept "away" so every notice is pushed; answers who threw. */
  async function playOut(id: string, pick: (as: string) => string) {
    const order: string[] = [];
    for (let guard = 0; guard < 20 && row(id).status === "ACTIVE"; guard++) {
      const v = await view(B, id);
      Object.assign(row(id), { inviterSeenAt: AWAY(), inviteeSeenAt: AWAY() });
      const as = v.turn === "you" ? B : A;
      order.push(as);
      const res = await bowl(as, id, pick(as));
      if (res.error) throw new Error(res.error);
    }
    return order;
  }

  it("stores a Quick invite as level 'quick' (a single game), which the invitee sees before answering; a full invite writes what it always did", async () => {
    const id = await quickInvited();
    expect(createdData[0]).toMatchObject({ gameKey: "bowling", level: "quick", firstMoverId: B });
    expect(createdData[0]).not.toHaveProperty("seriesGame");
    expect(row(id).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    const invited = await view(B, id);
    expect(invited).toMatchObject({ status: "INVITED", bowlingFormat: "quick", level: null, series: null });
    expect(((await getGameMatches({ game: "bowling" })) as { matches: unknown[] }).matches[0]).toMatchObject({ id, bowlingFormat: "quick" });
    // A full game, sent as "full" or with no format (every older tab): the same row as before Quick games, no level.
    me = A;
    await cancelMatchInvite({ matchId: id });
    const full = idOf(await inviteToMatch({ game: "bowling", space: circle, inviteeId: B, format: "full" }));
    me = A;
    await cancelMatchInvite({ matchId: full });
    const legacy = idOf(await inviteToMatch({ game: "bowling", space: circle, inviteeId: B }));
    for (const data of [createdData[1], createdData[2]]) {
      expect(data).not.toHaveProperty("level");
      expect(Object.keys(data).sort()).toEqual(Object.keys(createdData[2]).sort());
    }
    expect(await view(B, legacy)).toMatchObject({ bowlingFormat: "full", level: null });
  });

  it("refuses a Quick game as a best of three, a format on any other game and any other format, before any limiter", async () => {
    me = A;
    rateLimit.mockClear();
    const refused = [
      { game: "bowling", space: circle, inviteeId: B, format: "quick", bestOf: 3 },
      { game: "bowling", space: circle, inviteeId: B, format: "Quick" },
      { game: "bowling", space: circle, inviteeId: B, format: "fast" },
      { game: "bowling", space: circle, inviteeId: B, format: "" },
      { game: "bowling", space: circle, inviteeId: B, format: null },
      { game: "bowling", space: circle, inviteeId: B, level: "quick" },
      ...(["fourInARow", "chess", "pool", "snooker", "wordTiles", "ticTacToe"] as const).flatMap((game) => [
        { game, space: circle, inviteeId: B, format: "quick" },
        { game, space: circle, inviteeId: B, format: "full" },
      ]),
    ];
    for (const input of refused) expect(await inviteToMatch(input as never), JSON.stringify(input)).toEqual({ error: "invalid" });
    expect(createdData).toHaveLength(0);
    expect(rateLimit).not.toHaveBeenCalled();
    // A full best of three and a quick single game are both fine.
    expect(await inviteToMatch({ game: "bowling", space: circle, inviteeId: B, format: "full", bestOf: 3 })).toMatchObject({ error: null });
    expect(createdData[0]).toMatchObject({ seriesGame: 1 });
    expect(createdData[0]).not.toHaveProperty("level");
  });

  it("plays a whole quick game: A B A B A B, a notice after every throw, the higher total takes it, nothing after", async () => {
    const id = await quickStarted();
    notifications = [];
    pushActivity.mockReset();
    const order = await playOut(id, (as) => (as === B ? STRIKE : CENTRE));
    expect(order).toEqual([B, A, B, A, B, A]);
    expect(row(id)).toMatchObject({ status: "FINISHED", moveCount: 6, level: "quick", openPairKey: null, endReason: "FINAL_TALLY", winnerId: B });
    const end = await view(B, id);
    expect(end).toMatchObject({ bowlingFormat: "quick", result: { endReason: "FINAL_TALLY", winner: "you" } });
    expect(end.bowling!.throws).toHaveLength(6);
    expect(end.bowling!.throws.every((t) => t.before === 1023)).toBe(true);
    const totals = end.bowling!.sheets.map((s) => s.total);
    expect(totals[0]).toBeGreaterThan(totals[1]);
    expect(end.bowling!.sheets.every((s) => s.counts.length === 3 && s.complete && s.frames.length === 0)).toBe(true);
    // Six pushes: five quick-throw sentences, then the finish (A threw last, so B is told how it ended).
    const pushes = turnPushes();
    expect(pushes).toHaveLength(6);
    expect(pushes.slice(0, 5).map((c) => c[4])).toEqual(Array(5).fill(QUICK_TURN_PUSH));
    expect(pushes.slice(0, 5).map((c) => c[0])).toEqual([A, B, A, B, A]);
    expect(pushes[5][0]).toBe(B);
    expect(pushes[5][4]).not.toEqual(QUICK_TURN_PUSH);
    // B's latest turn row (B looked at the game between throws, so earlier rows were read and new ones made).
    const rowsB = notifications.filter((n) => n.type === "GAME_MATCH_TURN" && n.recipientId === B);
    expect(rowsB.at(-1)).toEqual(expect.objectContaining({ actorId: A, messageData: "game_over:bowling:yours" }));
    expect(rowsB.slice(0, -1).every((n) => n.messageData === "game_turn_bowling_quick")).toBe(true);
    expect(await bowl(B, id, CENTRE)).toEqual({ error: "finished" });
    expect(await bowl(A, id, CENTRE)).toEqual({ error: "finished" });
  });

  it("calls equal totals a draw after six throws (no roll-off), and writes a double tap once", async () => {
    const id = await quickStarted();
    me = B;
    expect(await playMatchMove({ matchId: id, move: GUTTER, expectedMoveCount: 0 })).toMatchObject({ error: null, match: { turn: "them" } });
    expect(await playMatchMove({ matchId: id, move: GUTTER, expectedMoveCount: 0 })).toEqual({ error: "stale" });
    expect(await bowl(B, id, GUTTER)).toEqual({ error: "not_your_turn" });
    await playOut(id, () => GUTTER);
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "DRAW", winnerId: null, moveCount: 6 });
    expect((await view(A, id)).result).toEqual({ endReason: "DRAW", winner: null });
  });

  it("Play again keeps the Quick game (a single game each time), with a new secret and the first throw alternating", async () => {
    const g1 = await quickStarted();
    await playOut(g1, () => GUTTER);
    me = A;
    const g2 = idOf(await playAgain({ matchId: g1 }));
    expect(row(g2)).toMatchObject({ gameKey: "bowling", status: "INVITED", level: "quick", firstMoverId: A, rematchOfId: g1, inviterId: A });
    expect(row(g2).seriesGame ?? null).toBeNull();
    expect(row(g2).secretSeed).not.toBe(row(g1).secretSeed);
    expect(await view(B, g2)).toMatchObject({ bowlingFormat: "quick" });
    me = B;
    await respondToMatchInvite({ matchId: g2, accept: true });
    expect(await playOut(g2, () => GUTTER)).toEqual([A, B, A, B, A, B]);
    me = B;
    const g3 = idOf(await playAgain({ matchId: g2 }));
    expect(row(g3)).toMatchObject({ level: "quick", rematchOfId: g2 });
    // Whoever did not throw first in game 2 (B) throws first in game 3.
    expect(row(g3).firstMoverId).toBe(B);
  });

  it("leaves a full best of three as it was: every Next game is the full game (no level)", async () => {
    me = A;
    const g1 = idOf(await inviteToMatch({ game: "bowling", space: circle, inviteeId: B, bestOf: 3 }));
    me = B;
    await respondToMatchInvite({ matchId: g1, accept: true });
    me = B;
    await resignMatch({ matchId: g1 });
    me = A;
    const g2 = idOf(await playAgain({ matchId: g1 }));
    expect(row(g2)).toMatchObject({ status: "ACTIVE", seriesGame: 2, seriesId: g1 });
    expect(row(g2).level ?? null).toBeNull();
    expect(await view(A, g2)).toMatchObject({ bowlingFormat: "full" });
  });
});
