import { beforeEach, describe, expect, it, vi } from "vitest";
import { wordTilesDictionary } from "@/lib/games/word-tiles/dictionary-server";
import { wordTilesMatchRandom } from "@/lib/games/word-tiles/match-random";
import { replayGroupMatch } from "@/lib/games/word-tiles/group-match";
import { generateMoves } from "@/lib/games/word-tiles/movegen";
import { WORD_TILES_EN, formatMove } from "@/lib/games/word-tiles/rules";
import { seededRandom } from "@/lib/games/seeded";

// Word Tiles group games (actions/game-group-matches.ts) against an in-memory database: invites only to members of the
// same Circle or Collab (non-members, blocks between ANY two, inactive/unverified/guest accounts, oneself, duplicates,
// too many and too few refused), one open group game per host and space, accept/decline and the lobby rule (starts by
// itself with everyone answered and 3+ in; the host may start with 3+; never with fewer), a seeded turn order, only the
// player on turn plays, stale boards, non-players refused, racks and the secret never in any view or the export,
// leaving mid-game (rack back to the bag, last player left takes it), the 7-day abandon rule and invite expiry applied
// lazily, a block or someone leaving the space mid-game, account deletion (a seat with no row leaves; the host role is
// handed over), hidden-chat peers, Game notifications off, rate limits, and the two-player actions never seeing a
// group game. Ends with whole random games for 3 and 4 players played through the actions.

const A = "cplayeraaaa1"; // host
const B = "cplayerbbbb1";
const C = "cplayercccc1";
const D = "cplayerdddd1";
const E = "cplayereeee1"; // not in the Circle
const CIRCLE = "ccircle00001";
const SPACE = { kind: "CIRCLE" as const, id: CIRCLE };

type Row = Record<string, unknown> & { id: string };
let matches: Row[];
let players: Row[];
let notifications: Row[];
let circleMembers: Set<string>;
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

function cond(v: unknown, c: unknown): boolean {
  if (c && typeof c === "object" && !(c instanceof Date) && !Array.isArray(c)) {
    const o = c as Record<string, unknown>;
    if ("in" in o && !(o.in as unknown[]).includes(v)) return false;
    if ("notIn" in o && (o.notIn as unknown[]).includes(v)) return false;
    if ("lte" in o && !(v instanceof Date && v.getTime() <= (o.lte as Date).getTime())) return false;
    if ("not" in o && v === o.not) return false;
    return true;
  }
  return (v ?? (c === false ? false : v)) === c;
}

function playerMatches(p: Row, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k === "match") {
      const m = matches.find((x) => x.id === p.matchId);
      if (!m || !matchMatches(m, v as Record<string, unknown>)) return false;
    } else if (k === "OR") {
      if (!(v as Record<string, unknown>[]).some((w) => playerMatches(p, w))) return false;
    } else if (!cond(p[k], v)) return false;
  }
  return true;
}

function matchMatches(r: Row, where: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(where)) {
    if (k === "OR") {
      if (!(v as Record<string, unknown>[]).some((w) => matchMatches(r, w))) return false;
    } else if (k === "AND") {
      if (!(v as Record<string, unknown>[]).every((w) => matchMatches(r, w))) return false;
    } else if (k === "NOT") {
      if (matchMatches(r, v as Record<string, unknown>)) return false;
    } else if (k === "players") {
      const some = (v as { some: Record<string, unknown> }).some;
      if (!players.some((p) => p.matchId === r.id && playerMatches(p, some))) return false;
    } else if (!cond(r[k], v)) return false;
  }
  return true;
}

const person = (id: string) => ({ id, name: users[id]?.name ?? null, username: users[id]?.username ?? null });
function shaped(r: Row, select?: Record<string, unknown>) {
  const sel = (select?.players as { where?: Record<string, unknown> } | undefined) ?? undefined;
  const ps = players.filter((p) => p.matchId === r.id && (!sel?.where || playerMatches(p, sel.where)));
  return {
    ...r,
    players: ps.map((p) => ({ ...p, user: person(p.userId as string) })),
    inviter: person(r.inviterId as string),
    invitee: person(r.inviteeId as string),
    circle: r.circleId ? { id: r.circleId, name: "Runners" } : null,
    collab: null,
  };
}

const db = {
  gameMatch: {
    findUnique: async ({ where }: { where: { id?: string; openPairKey?: string } }) => {
      const r = matches.find((m) => (where.id ? m.id === where.id : m.openPairKey === where.openPairKey));
      return r ? shaped(r) : null;
    },
    findFirst: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, unknown> }) => {
      const r = matches.find((m) => matchMatches(m, where));
      return r ? shaped(r, select) : null;
    },
    findMany: async ({ where, take, select }: { where: Record<string, unknown>; take?: number; select?: Record<string, unknown> }) =>
      matches.filter((m) => matchMatches(m, where)).slice(0, take ?? 1000).map((m) => shaped(m, select)),
    count: async ({ where }: { where: Record<string, unknown> }) => matches.filter((m) => matchMatches(m, where)).length,
    create: async ({ data }: { data: Row & { players?: { create: Row[] } } }) => {
      if (data.openPairKey && matches.some((m) => m.openPairKey === data.openPairKey)) {
        const { Prisma } = await import("@/generated/prisma/client");
        throw new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
      }
      const now = new Date();
      const { players: nested, ...rest } = data;
      const r: Row = {
        status: "INVITED",
        moves: "",
        moveCount: 0,
        winnerId: null,
        endReason: null,
        lastMoveAt: null,
        respondedAt: null,
        finishedAt: null,
        isGroup: false,
        groupSeats: null,
        createdAt: now,
        updatedAt: now,
        ...rest,
        id: `cmatch${String(++idSeq).padStart(6, "0")}`,
      };
      matches.push(r);
      for (const p of nested?.create ?? []) {
        players.push({ seat: null, seenAt: null, respondedAt: null, leftAt: null, status: "INVITED", createdAt: new Date(now.getTime() + players.length), ...p, id: `cplayer${++idSeq}`, matchId: r.id });
      }
      return { id: r.id };
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = matches.filter((m) => matchMatches(m, where));
      for (const m of hit) Object.assign(m, data, { updatedAt: new Date() });
      return { count: hit.length };
    },
  },
  gameMatchPlayer: {
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = players.filter((p) => playerMatches(p, where));
      for (const p of hit) Object.assign(p, data);
      return { count: hit.length };
    },
    findMany: async ({ where }: { where: Record<string, unknown> }) => players.filter((p) => playerMatches(p, where)),
  },
  circleMembership: {
    findMany: async ({ where }: { where: { circleId: string; userId: { in: string[] } } }) =>
      where.circleId === CIRCLE ? where.userId.in.filter((id) => circleMembers.has(id)).map((userId) => ({ userId })) : [],
    findUnique: async ({ where }: { where: { userId_circleId: { userId: string; circleId: string } } }) =>
      where.userId_circleId.circleId === CIRCLE && circleMembers.has(where.userId_circleId.userId) ? { circle: { name: "Runners" } } : null,
  },
  collabParticipant: { findUnique: async () => null, findMany: async () => [] },
  collabBoardPost: { findUnique: async () => ({ authorId: A }) },
  block: {
    findMany: async ({ where }: { where: { blockerId: { in: string[] }; blockedId: { in: string[] } } }) =>
      [...blocks]
        .map((pair) => pair.split("|"))
        .filter(([x, y]) => where.blockerId.in.includes(x) && where.blockedId.in.includes(y))
        .map(([blockerId, blockedId]) => ({ blockerId, blockedId })),
  },
  user: {
    findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.filter((id) => users[id]).map((id) => ({ id, ...users[id] })),
    findUnique: async ({ where, select }: { where: { id: string }; select?: Record<string, boolean> }) => {
      const u = users[where.id];
      if (!u) return null;
      if (!select) return u;
      return Object.fromEntries(Object.keys(select).map((k) => [k, (u as Record<string, unknown>)[k]]));
    },
  },
  notification: {
    create: async ({ data }: { data: Row }) => {
      const r = { ...data, id: `cnotif${++idSeq}`, readAt: null, createdAt: new Date() } as Row;
      notifications.push(r);
      return { id: r.id };
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) => notifications.find((n) => playerMatches(n, where)) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
      Object.assign(notifications.find((n) => n.id === where.id)!, data);
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const hit = notifications.filter((n) => playerMatches(n, where));
      for (const n of hit) Object.assign(n, data);
      return { count: hit.length };
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const before = notifications.length;
      notifications = notifications.filter((n) => !playerMatches(n, where));
      return { count: before - notifications.length };
    },
  },
  $transaction: async (fn: unknown) => (typeof fn === "function" ? (fn as (tx: unknown) => unknown)(db) : Promise.all(fn as unknown[])),
};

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
// A push with its own line (notifyMatchTurn's notice variant) lands on the same spy with that line, in English and
// French, as a fifth argument.
vi.mock("@/lib/notify-push", () => ({
  pushActivityNotification: (...args: unknown[]) => pushActivity(...args),
  pushActivityNotificationWithBody: (recipientId: string, type: string, name: string | null, body: (locale: string) => string, url?: string) =>
    pushActivity(recipientId, type, name, url, { body: body("en"), bodyFr: body("fr") }),
  // A notice that names nobody: its own title (in English and French) where the actor's name would be.
  pushTitledActivityNotification: (
    recipientId: string,
    type: string,
    title: (locale: string) => string,
    body: (locale: string) => string,
    url?: string,
  ) => pushActivity(recipientId, type, { title: title("en"), titleFr: title("fr") }, url, { body: body("en"), bodyFr: body("fr") }),
}));
const LEFT_PUSH = {
  body: "left your Word Tiles group game: it's your turn",
  bodyFr: "A quitté votre partie à plusieurs de Tuiles de mots : c'est à vous de jouer",
};
const PLAYER_LEFT_PUSH = {
  body: "A player left your Word Tiles group game: it's your turn",
  bodyFr: "Un joueur a quitté votre partie à plusieurs de Tuiles de mots : c'est à vous de jouer",
};
const PLAYER_LEFT_TITLE = { title: "Word Tiles", titleFr: "Tuiles de mots" };
vi.mock("@/lib/push", () => ({ sendPushToUser: (...args: unknown[]) => hiddenPushes("web", ...args) }));
vi.mock("@/lib/fcm", () => ({ sendFcmActivityToUser: (...args: unknown[]) => hiddenPushes("fcm", ...args) }));
vi.mock("@/lib/realtime-server", () => ({
  notifyBadgeChange: async () => {},
  publishEvents: async (events: unknown) => published(events),
}));
// Every query the server half makes (for the batching check): one count per model call, transactions excluded.
let queries: string[] = [];
const counted = new Proxy(db, {
  get(target, model: string) {
    const value = (target as Record<string, unknown>)[model];
    if (model === "$transaction" || typeof value !== "object" || value === null) return value;
    return new Proxy(value as Record<string, unknown>, {
      get(m, method: string) {
        const fn = m[method];
        return typeof fn === "function"
          ? (...args: unknown[]) => {
              queries.push(`${model}.${method}`);
              return (fn as (...a: unknown[]) => unknown)(...args);
            }
          : fn;
      },
    });
  },
});
vi.mock("@/lib/prisma", () => ({ prisma: counted }));

const actions = await import("@/app/actions/game-group-matches");
const {
  createWordTilesGroup,
  respondToWordTilesGroup,
  startWordTilesGroup,
  cancelWordTilesGroup,
  leaveWordTilesGroup,
  playWordTilesGroupTurn,
  getWordTilesGroup,
  getWordTilesGroups,
} = actions;
const pairActions = await import("@/app/actions/game-matches");
const { handOverGroupGamesBeforeAccountDeletion, endGroupMatchesBetween, groupProblems } = await import("@/lib/games/group-matches-data");
const { loadGroupMatchExport } = await import("@/lib/games/match-export");

const dict = wordTilesDictionary();
const verified = (name: string) => ({
  status: "ACTIVE",
  isGuestPreview: false,
  isAppReviewDemo: false,
  emailVerified: new Date("2026-01-01"),
  phoneVerifiedAt: null,
  name,
  username: name.toLowerCase(),
  gameNotifications: true,
});

beforeEach(() => {
  matches = [];
  players = [];
  notifications = [];
  circleMembers = new Set([A, B, C, D]);
  users = { [A]: verified("Amara"), [B]: verified("Bola"), [C]: verified("Chidi"), [D]: verified("Dayo"), [E]: verified("Ebere") };
  blocks = new Set();
  hiddenPeers = {};
  unlocked = new Set();
  me = A;
  rateLimit.mockReset().mockResolvedValue(true);
  pushActivity.mockReset();
  hiddenPushes.mockReset();
  published.mockReset();
});

const as = (id: string) => {
  me = id;
};
const row = (id: string) => matches.find((m) => m.id === id)!;
const seatOf = (id: string, userId: string) => players.find((p) => p.matchId === id && p.userId === userId)!.seat as number | null;
const userAtSeat = (id: string, seat: number) => players.find((p) => p.matchId === id && p.seat === seat)!.userId as string;
function stateOf(id: string) {
  const r = row(id);
  return replayGroupMatch(r.moves as string, r.groupSeats as number, { dict, random: wordTilesMatchRandom(r.secretSeed as string) }, `test:${id}`)!;
}

async function created(invitees = [B, C]) {
  as(A);
  const res = await createWordTilesGroup({ space: SPACE, inviteeIds: invitees });
  if (res.error) throw new Error(res.error);
  return res.matchId;
}

async function startedGame(invitees = [B, C]) {
  const id = await created(invitees);
  for (const p of invitees) {
    as(p);
    const res = await respondToWordTilesGroup({ matchId: id, accept: true });
    if (res.error) throw new Error(res.error);
  }
  expect(row(id).status).toBe("ACTIVE");
  return id;
}

async function turn(id: string, token: string) {
  const r = row(id);
  as(userAtSeat(id, stateOf(id).toMove));
  return playWordTilesGroupTurn({ matchId: id, move: token, expectedMoveCount: r.moveCount as number });
}

describe("creating a group game", () => {
  it("invites 2 or 3 members of the space, each with a bell row and a push; the host is in from the start", async () => {
    const id = await created([B, C, D]);
    expect(row(id)).toMatchObject({ isGroup: true, gameKey: "wordTiles", status: "INVITED", inviterId: A, inviteeId: A, circleId: CIRCLE });
    expect(row(id).secretSeed).toMatch(/^[0-9a-f]{64}$/);
    expect(row(id).openPairKey).toBe(`wordTilesGroup:${A}:CIRCLE:${CIRCLE}`);
    expect(players.map((p) => [p.userId, p.status])).toEqual([
      [A, "ACCEPTED"],
      [B, "INVITED"],
      [C, "INVITED"],
      [D, "INVITED"],
    ]);
    expect(notifications.map((n) => [n.recipientId, n.type])).toEqual([
      [B, "GAME_MATCH_INVITE"],
      [C, "GAME_MATCH_INVITE"],
      [D, "GAME_MATCH_INVITE"],
    ]);
    expect(pushActivity).toHaveBeenCalledWith(C, "GAME_MATCH_INVITE", "Amara", `/games?match=${id}`);
  });

  it("refuses non-members, blocks between ANY two, inactive/unverified/guest accounts, oneself, duplicates, too many or too few", async () => {
    const tryCreate = (inviteeIds: string[]) => createWordTilesGroup({ space: SPACE, inviteeIds });
    expect(await tryCreate([B, E])).toEqual({ error: "unavailable" });
    blocks.add(`${A}|${D}`);
    expect(await tryCreate([B, D])).toEqual({ error: "unavailable" });
    blocks.clear();
    users[C].status = "SUSPENDED";
    expect(await tryCreate([B, C])).toEqual({ error: "unavailable" });
    users[C] = { ...verified("Chidi"), emailVerified: null };
    expect(await tryCreate([B, C])).toEqual({ error: "unavailable" });
    users[C] = { ...verified("Chidi"), isGuestPreview: true };
    expect(await tryCreate([B, C])).toEqual({ error: "unavailable" });
    users[C] = verified("Chidi");
    circleMembers.delete(A);
    expect(await tryCreate([B, C])).toEqual({ error: "unavailable" });
    circleMembers.add(A);
    expect(await tryCreate([A, B])).toEqual({ error: "self" });
    expect(await tryCreate([B, B])).toEqual({ error: "invalid" });
    expect(await tryCreate([B])).toEqual({ error: "invalid" });
    expect(await tryCreate([B, C, D, E])).toEqual({ error: "invalid" });
    hiddenPeers[A] = [C];
    expect(await tryCreate([B, C])).toEqual({ error: "hidden_locked" });
    expect(matches).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  it("keeps one open group game per host and space, and rate-limits invites (per host and per person)", async () => {
    const id = await created();
    expect(await createWordTilesGroup({ space: SPACE, inviteeIds: [C, D] })).toEqual({ error: "already_open", matchId: id });
    // Another host in the same space may have their own.
    as(B);
    expect((await createWordTilesGroup({ space: SPACE, inviteeIds: [C, D] })).error).toBeNull();
    rateLimit.mockImplementation(async (name) => name !== "gameMatchInvitePair");
    as(C);
    expect(await createWordTilesGroup({ space: SPACE, inviteeIds: [A, D] })).toEqual({ error: "rate_limited" });
    expect(rateLimit).toHaveBeenCalledWith("gameMatchInvite", C);
  });

  it("is invisible to the two-player actions", async () => {
    const id = await created();
    expect(await pairActions.getGameMatch({ matchId: id })).toEqual({ error: "not_found" });
    expect(await pairActions.resignMatch({ matchId: id })).toEqual({ error: "not_found" });
    const list = await pairActions.getGameMatches({ game: "wordTiles" });
    expect(list).toEqual({ error: null, matches: [] });
  });
});

describe("the lobby", () => {
  it("starts by itself once everyone answered and 3+ are in, with a seeded turn order and a started notice to everyone else", async () => {
    const id = await startedGame([B, C]);
    const seats = [A, B, C].map((u) => seatOf(id, u));
    expect([...seats].sort()).toEqual([0, 1, 2]);
    expect(row(id).groupSeats).toBe(3);
    const first = userAtSeat(id, 0);
    const started = notifications.filter((n) => n.gameMatchId === id && String(n.type).startsWith("GAME_MATCH_STARTED"));
    // C's accept started it, so C (looking at it) gets nothing; the first player gets only the "you go first" variant.
    expect(started.map((n) => n.recipientId).sort()).toEqual([A, B].sort());
    for (const n of started) {
      if (n.recipientId === first) expect(n).toMatchObject({ type: "GAME_MATCH_STARTED_YOU_FIRST", actorId: C });
      else expect(n).toMatchObject({ type: "GAME_MATCH_STARTED", actorId: first });
    }
    expect(notifications.some((n) => n.type === "GAME_MATCH_TURN")).toBe(false);
  });

  it("sends no started notice to someone with Game notifications off, and none named after a hidden-chat peer", async () => {
    users[A].gameNotifications = false;
    hiddenPeers[B] = [C];
    unlocked.add(B);
    const id = await created([B, C]);
    as(B);
    await respondToWordTilesGroup({ matchId: id, accept: true });
    as(C);
    await respondToWordTilesGroup({ matchId: id, accept: true });
    const started = notifications.filter((n) => String(n.type).startsWith("GAME_MATCH_STARTED"));
    expect(started.some((n) => n.recipientId === A)).toBe(false);
    // B's notice is named after C (whoever goes first, C started it or goes first): no row, a neutral push at most.
    const first = userAtSeat(id, 0);
    if (first === C || first === B) expect(started.some((n) => n.recipientId === B)).toBe(false);
  });

  it("waits for the last answer, lets the host start early with 3 in (dropping the unanswered), never with fewer", async () => {
    const id = await created([B, C, D]);
    as(B);
    await respondToWordTilesGroup({ matchId: id, accept: true });
    as(A);
    expect(await startWordTilesGroup({ matchId: id })).toEqual({ error: "not_enough" });
    as(B);
    expect(await startWordTilesGroup({ matchId: id })).toEqual({ error: "not_host" });
    as(C);
    await respondToWordTilesGroup({ matchId: id, accept: true });
    expect(row(id).status).toBe("INVITED");
    as(A);
    const res = await startWordTilesGroup({ matchId: id });
    expect(res.error).toBeNull();
    expect(row(id)).toMatchObject({ status: "ACTIVE", groupSeats: 3 });
    expect(players.find((p) => p.userId === D)).toMatchObject({ status: "EXPIRED", seat: null });
    expect(notifications.some((n) => n.recipientId === D && n.type === "GAME_MATCH_INVITE")).toBe(false);
    as(D);
    expect(await respondToWordTilesGroup({ matchId: id, accept: true })).toEqual({ error: "expired" });
  });

  it("ends without starting once 3 can't be reached; a host can cancel; an invitee who said yes can step out", async () => {
    const id = await created([B, C]);
    as(B);
    await respondToWordTilesGroup({ matchId: id, accept: false });
    expect(row(id).status).toBe("EXPIRED");
    expect(row(id).openPairKey).toBeNull();
    const id2 = await created([B, C, D]);
    as(B);
    await respondToWordTilesGroup({ matchId: id2, accept: true });
    expect((await leaveWordTilesGroup({ matchId: id2 })).error).toBeNull();
    expect(players.find((p) => p.matchId === id2 && p.userId === B)!.status).toBe("DECLINED");
    as(A);
    expect(await leaveWordTilesGroup({ matchId: id2 })).toEqual({ error: "not_host" });
    expect(await cancelWordTilesGroup({ matchId: id2 })).toEqual({ error: null });
    expect(row(id2).status).toBe("CANCELLED");
    expect(notifications.filter((n) => n.gameMatchId === id2 && n.type === "GAME_MATCH_INVITE")).toEqual([]);
  });

  it("never reveals a block between two invitees to the host: the invite goes out, the later one to accept is quietly dropped", async () => {
    blocks.add(`${C}|${D}`);
    const id = await created([B, C, D]);
    expect(players.filter((p) => p.matchId === id)).toHaveLength(4);
    as(B);
    expect((await respondToWordTilesGroup({ matchId: id, accept: true })).error).toBeNull();
    as(C);
    expect((await respondToWordTilesGroup({ matchId: id, accept: true })).error).toBeNull();
    as(D);
    // D's view of the lobby leaves C (blocked with D) out entirely.
    const seen = await getWordTilesGroup({ matchId: id });
    if (seen.error) throw new Error(seen.error);
    expect(seen.group.players.map((p) => p.id)).not.toContain(C);
    // D's accept is refused with the plain "unavailable" (no names); D is dropped like "said not now".
    expect(await respondToWordTilesGroup({ matchId: id, accept: true })).toEqual({ error: "unavailable" });
    expect(players.find((p) => p.matchId === id && p.userId === D)!.status).toBe("DECLINED");
    // Nobody is left to answer and 3 are in: the game starts without D.
    expect(row(id)).toMatchObject({ status: "ACTIVE", groupSeats: 3 });
    as(A);
    const view = await getWordTilesGroup({ matchId: id });
    if (view.error) throw new Error(view.error);
    expect(view.group.players.find((p) => p.id === D)!.status).toBe("DECLINED");
    expect(JSON.stringify(view)).not.toMatch(/block/i);
  });

  it("a block made in a lobby makes the blocker quietly leave it (or, as host, cancels it); a game in progress ends", async () => {
    const id = await created([B, C, D]);
    as(B);
    await respondToWordTilesGroup({ matchId: id, accept: true });
    blocks.add(`${C}|${B}`);
    await Promise.all(endGroupMatchesBetween(C, B));
    expect(players.find((p) => p.matchId === id && p.userId === C)!.status).toBe("DECLINED");
    expect(players.find((p) => p.matchId === id && p.userId === B)!.status).toBe("ACCEPTED");
    expect(row(id).status).toBe("INVITED");
    blocks.add(`${A}|${D}`);
    await Promise.all(endGroupMatchesBetween(A, D));
    expect(row(id).status).toBe("CANCELLED");
    blocks.clear();
    const game = await startedGame([B, C]);
    await Promise.all(endGroupMatchesBetween(B, C));
    expect(row(game)).toMatchObject({ status: "FINISHED", endReason: "ENDED", winnerId: null });
  });

  it("drops an invitee who left the space when they accept, and expires unanswered invites lazily after 24 hours", async () => {
    const id = await created([B, C, D]);
    circleMembers.delete(D);
    as(B);
    expect((await respondToWordTilesGroup({ matchId: id, accept: true })).error).toBeNull();
    as(D);
    expect(await respondToWordTilesGroup({ matchId: id, accept: true })).toEqual({ error: "unavailable" });
    expect(players.find((p) => p.userId === D)!.status).toBe("DECLINED");
    // B in, C still to answer: past 24 hours only 2 are in, so it ends without starting.
    row(id).inviteExpiresAt = new Date(Date.now() - 1000);
    as(A);
    const res = await getWordTilesGroup({ matchId: id });
    expect(res.error).toBeNull();
    expect(row(id).status).toBe("EXPIRED");
    expect(players.find((p) => p.userId === C)!.status).toBe("EXPIRED");
  });
});

describe("playing", () => {
  it("lets only the player on turn play, refuses stale boards and people outside the game", async () => {
    const id = await startedGame([B, C]);
    const s = stateOf(id);
    const onTurn = userAtSeat(id, s.toMove);
    const other = [A, B, C].find((u) => u !== onTurn)!;
    as(other);
    expect(await playWordTilesGroupTurn({ matchId: id, move: "-", expectedMoveCount: 0 })).toEqual({ error: "not_your_turn" });
    as(onTurn);
    expect(await playWordTilesGroupTurn({ matchId: id, move: "-", expectedMoveCount: 3 })).toEqual({ error: "stale" });
    expect(await playWordTilesGroupTurn({ matchId: id, move: "L0", expectedMoveCount: 0 })).toEqual({ error: "invalid" });
    expect((await playWordTilesGroupTurn({ matchId: id, move: "-", expectedMoveCount: 0 })).error).toBeNull();
    // A double tap of the same turn is stale.
    expect(await playWordTilesGroupTurn({ matchId: id, move: "-", expectedMoveCount: 0 })).toEqual({ error: "stale" });
    as(E);
    expect(await getWordTilesGroup({ matchId: id })).toEqual({ error: "not_found" });
    expect(await playWordTilesGroupTurn({ matchId: id, move: "-", expectedMoveCount: 1 })).toEqual({ error: "not_found" });
  });

  it("checks the whole group in a fixed number of queries per turn, whatever its size", async () => {
    const counts: number[] = [];
    for (const invitees of [[B, C], [B, C, D]]) {
      const id = await startedGame(invitees);
      queries = [];
      await groupProblems({ id: A, isAppReviewDemo: false }, SPACE, [A, ...invitees]);
      expect(queries.sort()).toEqual(["block.findMany", "circleMembership.findMany", "user.findMany"]);
      queries = [];
      expect((await turn(id, "-")).error).toBeNull();
      counts.push(queries.length);
      matches = [];
      players = [];
    }
    // A 4-player turn costs no more queries than a 3-player one (the old per-person and per-pair checks grew with N).
    expect(counts[1]).toBe(counts[0]);
  });

  it("refuses a word not in the list with the words, and keeps the turn", async () => {
    const id = await startedGame([B, C]);
    const res = await turn(id, "P77Q78Q");
    expect(res.error).toBe("illegal_move");
    expect(row(id).moveCount).toBe(0);
  });

  it("never puts another player's rack, the bag or the secret in any view, list or export", async () => {
    const id = await startedGame([B, C, D]);
    const { moves } = generateMoves(WORD_TILES_EN, stateOf(id).board, stateOf(id).racks[0], dict);
    expect((await turn(id, formatMove({ kind: "place", tiles: moves[0].tiles }))).error).toBeNull();
    const s = stateOf(id);
    const swap = `X${s.racks[s.toMove].slice(0, 2)}`;
    expect((await turn(id, swap)).error).toBeNull();
    const after = stateOf(id);
    for (const u of [A, B, C, D]) {
      as(u);
      const one = await getWordTilesGroup({ matchId: id });
      const list = await getWordTilesGroups();
      if (one.error || list.error) throw new Error("read failed");
      const seat = seatOf(id, u)!;
      expect(one.group.wordTiles!.rack).toBe(after.racks[seat]);
      expect(one.group.wordTiles!.tileCounts).toEqual([7, 7, 7, 7]);
      expect(one.group.wordTiles!.publicMoves.split(" ")[1]).toBe("X2");
      const exported = await loadGroupMatchExport(u, { conversationIds: [], peerIds: [] });
      for (const text of [JSON.stringify(one), JSON.stringify(list), JSON.stringify(exported)]) {
        for (const other of [0, 1, 2, 3].filter((x) => x !== seat)) expect(text).not.toContain(`"${after.racks[other]}"`);
        expect(text).not.toContain(after.bag);
        expect(text).not.toContain(row(id).secretSeed as string);
        expect(text).not.toContain(swap);
      }
    }
  });

  it("tells only the player now on turn (one unread row per game), and nobody with Game notifications off", async () => {
    const id = await startedGame([B, C]);
    notifications = [];
    const next = userAtSeat(id, 1);
    users[next].gameNotifications = false;
    expect((await turn(id, "-")).error).toBeNull();
    expect(notifications).toEqual([]);
    users[next].gameNotifications = true;
    const third = userAtSeat(id, 2);
    expect((await turn(id, "-")).error).toBeNull();
    expect(notifications.map((n) => [n.recipientId, n.type])).toEqual([[third, "GAME_MATCH_TURN"]]);
    // An ordinary turn: "<name> took their turn in your game of Word Tiles".
    expect(notifications[0]).toMatchObject({ messageData: "game_turn:wordTiles" });
  });

  it("a hidden-chat peer in the group keeps it behind the PIN and out of the list", async () => {
    const id = await startedGame([B, C]);
    hiddenPeers[B] = [C];
    as(B);
    expect(await getWordTilesGroup({ matchId: id })).toEqual({ error: "hidden_locked" });
    expect(await getWordTilesGroups()).toEqual({ error: null, groups: [] });
    unlocked.add(B);
    expect((await getWordTilesGroup({ matchId: id })).error).toBeNull();
  });

  it("rate-limits turns and lobby changes", async () => {
    const id = await startedGame([B, C]);
    rateLimit.mockResolvedValue(false);
    expect(await turn(id, "-")).toEqual({ error: "rate_limited" });
    expect(await leaveWordTilesGroup({ matchId: id })).toEqual({ error: "rate_limited" });
    expect(await getWordTilesGroup({ matchId: id })).toEqual({ error: "rate_limited" });
  });
});

describe("leaving, abandoning, removal and deletion", () => {
  it("a resignation puts the rack back into the bag and the game goes on; the last player left takes it", async () => {
    const id = await startedGame([B, C]);
    const before = stateOf(id);
    as(userAtSeat(id, 2));
    expect((await leaveWordTilesGroup({ matchId: id })).error).toBeNull();
    const after = stateOf(id);
    expect(after.out[2]).toBe(true);
    expect(after.bag.length).toBe(before.bag.length + 7);
    expect(row(id).status).toBe("ACTIVE");
    expect(players.find((p) => p.seat === 2 && p.matchId === id)!.status).toBe("OUT");
    as(userAtSeat(id, 0));
    expect((await leaveWordTilesGroup({ matchId: id })).error).toBeNull();
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "RESIGNED", winnerId: userAtSeat(id, 1) });
    as(userAtSeat(id, 1));
    const view = await getWordTilesGroup({ matchId: id });
    if (view.error) throw new Error(view.error);
    expect(view.group.result).toEqual({ endReason: "RESIGNED", winners: [1] });
  });

  it("removes the player on turn after 7 days without a move (lazily), and the game goes on", async () => {
    const id = await startedGame([B, C, D]);
    row(id).lastMoveAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const idle = userAtSeat(id, 0);
    as(userAtSeat(id, 3));
    const res = await getWordTilesGroup({ matchId: id });
    if (res.error) throw new Error(res.error);
    expect(res.group.wordTiles!.out).toEqual([true, false, false, false]);
    expect(players.find((p) => p.userId === idle && p.matchId === id)!.status).toBe("OUT");
    expect(row(id).status).toBe("ACTIVE");
    // Named after the player who was removed: "<idle> left your Word Tiles group game: it's your turn".
    expect(notifications).toContainEqual(
      expect.objectContaining({ recipientId: userAtSeat(id, 1), actorId: idle, type: "GAME_MATCH_TURN", messageData: "game_left_your_turn" }),
    );
  });

  it("the player on turn leaving tells the next player it is their turn, named as having left; a later turn clears that", async () => {
    const id = await startedGame([B, C]);
    const leaver = userAtSeat(id, 0);
    const nextUp = userAtSeat(id, 1);
    players.find((p) => p.matchId === id && p.userId === nextUp)!.seenAt = null;
    notifications = [];
    pushActivity.mockReset();
    as(leaver);
    expect((await leaveWordTilesGroup({ matchId: id })).error).toBeNull();
    expect(notifications).toEqual([
      expect.objectContaining({ recipientId: nextUp, actorId: leaver, type: "GAME_MATCH_TURN", gameMatchId: id, messageData: "game_left_your_turn" }),
    ]);
    expect(notifications[0]).not.toHaveProperty("message");
    const turnPushes = pushActivity.mock.calls.filter((call) => call[1] === "GAME_MATCH_TURN");
    expect(turnPushes).toEqual([[nextUp, "GAME_MATCH_TURN", users[leaver].name, `/games?match=${id}`, LEFT_PUSH]]);
    // nextUp passes, then the last player passes back to nextUp: the same unread row is bumped as an ordinary move.
    expect((await turn(id, "-")).error).toBeNull();
    expect((await turn(id, "-")).error).toBeNull();
    const forNext = notifications.filter((n) => n.recipientId === nextUp);
    expect(forNext).toEqual([expect.objectContaining({ actorId: userAtSeat(id, 2), messageData: "game_turn:wordTiles", readAt: null })]);
  });

  it("someone leaving while it isn't their turn tells nobody", async () => {
    const id = await startedGame([B, C]);
    notifications = [];
    pushActivity.mockReset();
    as(userAtSeat(id, 2));
    expect((await leaveWordTilesGroup({ matchId: id })).error).toBeNull();
    expect(notifications).toEqual([]);
    expect(pushActivity).not.toHaveBeenCalled();
  });

  it("a block between two players mid-game ends it for everyone with no result", async () => {
    const id = await startedGame([B, C]);
    const others = [A, B, C].filter((u) => u !== userAtSeat(id, 0));
    blocks.add(`${others[0]}|${others[1]}`);
    expect(await turn(id, "-")).toEqual({ error: "unavailable" });
    expect(row(id)).toMatchObject({ status: "FINISHED", endReason: "ENDED", winnerId: null });
  });

  it("someone who left the space is removed like a resignation on the next turn", async () => {
    const id = await startedGame([B, C, D]);
    const gone = userAtSeat(id, 2);
    circleMembers.delete(gone);
    const s0 = row(id).moveCount as number;
    // The player on turn's board is behind once the removal lands, so they reload and play.
    expect(await turn(id, "-")).toEqual({ error: "stale" });
    expect(row(id).moveCount).toBe(s0 + 1);
    expect(stateOf(id).out[2]).toBe(true);
    expect((await turn(id, "-")).error).toBeNull();
  });

  it("a player on turn whose seat is OUT without a leave: whoever reads next settles it, the next player told without a name", async () => {
    // settleGroup removes the seat at the reader's request; the turn passes to the second player, whose notice used to
    // name the reader as having "played their move".
    const id = await startedGame([B, C]);
    const gone = userAtSeat(id, 0);
    const nextUp = userAtSeat(id, 1);
    const reader = userAtSeat(id, 2);
    players.find((p) => p.matchId === id && p.userId === nextUp)!.seenAt = null;
    players.find((p) => p.matchId === id && p.userId === gone)!.status = "OUT";
    notifications = [];
    pushActivity.mockReset();
    as(reader);
    expect((await getWordTilesGroup({ matchId: id })).error).toBeNull();
    expect(stateOf(id).out[0]).toBe(true);
    expect(notifications).toEqual([
      expect.objectContaining({ recipientId: nextUp, actorId: reader, type: "GAME_MATCH_TURN", messageData: "game_player_left_your_turn" }),
    ]);
    const turnPushes = pushActivity.mock.calls.filter((call) => call[1] === "GAME_MATCH_TURN");
    expect(turnPushes).toEqual([[nextUp, "GAME_MATCH_TURN", PLAYER_LEFT_TITLE, `/games?match=${id}`, PLAYER_LEFT_PUSH]]);
  });

  it("an account deleted while on turn: whoever reads next settles it, and the next player is told without a name", async () => {
    const id = await startedGame([B, C]);
    const gone = userAtSeat(id, 0);
    const nextUp = userAtSeat(id, 1);
    const reader = userAtSeat(id, 2);
    if (gone === A) await handOverGroupGamesBeforeAccountDeletion(A);
    players = players.filter((p) => !(p.matchId === id && p.userId === gone));
    notifications = [];
    as(reader);
    expect((await getWordTilesGroup({ matchId: id })).error).toBeNull();
    expect(notifications).toEqual([
      expect.objectContaining({ recipientId: nextUp, actorId: reader, type: "GAME_MATCH_TURN", messageData: "game_player_left_your_turn" }),
    ]);
  });

  it("an account deleted mid-game (its row cascaded away) leaves; a host's game is handed over first", async () => {
    const id = await startedGame([B, C, D]);
    await handOverGroupGamesBeforeAccountDeletion(A);
    const heir = row(id).inviterId as string;
    expect(heir).not.toBe(A);
    expect(row(id).inviteeId).toBe(heir);
    // The cascade: A's player row goes with the account.
    const seatA = seatOf(id, A)!;
    players = players.filter((p) => p.userId !== A);
    as(heir);
    const res = await getWordTilesGroup({ matchId: id });
    if (res.error) throw new Error(res.error);
    expect(res.group.wordTiles!.out[seatA]).toBe(true);
    expect(row(id).status).toBe("ACTIVE");
  });
});

describe("whole games through the actions", () => {
  for (const invitees of [[B, C], [B, C, D]]) {
    it(`${invitees.length + 1} players: random legal turns to the end; the stored game replays to the live result`, async () => {
      const id = await startedGame(invitees);
      const next = seededRandom(invitees.length * 31);
      let guard = 0;
      while (row(id).status === "ACTIVE" && guard++ < 400) {
        const s = stateOf(id);
        const r = next();
        let token = "-";
        if (r > 0.1) {
          const { moves } = generateMoves(WORD_TILES_EN, s.board, s.racks[s.toMove], dict, 12_000);
          if (moves.length > 0) token = formatMove({ kind: "place", tiles: moves[Math.floor(next() * Math.min(8, moves.length))].tiles });
        }
        const res = await turn(id, token);
        if (res.error) throw new Error(res.error);
      }
      expect(row(id).status).toBe("FINISHED");
      expect(row(id).endReason).toBe("FINAL_TALLY");
      const final = stateOf(id);
      expect(final.over).toBe(true);
      as(A);
      const view = await getWordTilesGroup({ matchId: id });
      if (view.error) throw new Error(view.error);
      expect(view.group.result!.winners).toEqual(final.winners);
      expect(view.group.wordTiles!.final!.racks).toEqual(final.racks);
      expect(row(id).winnerId).toBe(final.winners.length === 1 ? userAtSeat(id, final.winners[0]) : null);
    });
  }
});
