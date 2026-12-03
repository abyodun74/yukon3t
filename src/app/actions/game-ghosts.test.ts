import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEAL_MIN_PLAY_MS, DEAL_MS_PER_STEP } from "@/lib/games/deals";
import { issueDealTicket } from "@/lib/games/deal-ticket";
import { ASSIST_DRIVER, driveRun } from "@/lib/games/racing/ai";
import { humanRun } from "@/lib/testing/racing-drivers";
import { RACING_MAX_STREAM_CHARS } from "@/lib/games/racing/inputs";
import { getTrack } from "@/lib/games/racing/tracks";

// Shared Ghost Racing runs (actions/game-ghosts.ts + lib/games/ghosts-data.ts) against an in-memory database: only a
// member of the Circle or Collab may share to it, list its runs or race one, and the owner must still be a member too;
// blocked pairs see nothing of each other's runs (both ways), inactive/unverified/guest owners' runs are hidden, a
// hidden-chat peer's run stays behind the PIN; a shared run is checked under a ticket for its own track (old enough for
// its ticks) and replayed to a finish before it is saved; one run per person, space and track (sharing again replaces
// it); only the owner can delete; lists never carry a time; nobody is ever notified; malformed and oversized streams are
// refused; the limiters apply. (Account / Circle / Collab deletion cascades are database rules: racing-guards.test.ts
// checks the schema and the migration's ON DELETE CASCADE.)

const SECRET = "test-auth-secret-for-game-ghosts-0123456789";
vi.stubEnv("AUTH_SECRET", SECRET);

const A = "cplayeraaaa1"; // shares
const B = "cplayerbbbb1"; // races
const C = "cplayercccc1"; // not a member
const CIRCLE = "ccircle00001";
const COLLAB = "ccollab00001";

type Ghost = {
  id: string;
  userId: string;
  spaceKind: "CIRCLE" | "COLLAB";
  circleId: string | null;
  collabId: string | null;
  spaceKey: string;
  trackKey: string;
  inputs: string;
  finishTicks: number;
  createdAt: Date;
  updatedAt: Date;
};
let ghosts: Ghost[];
let circleMembers: Set<string>;
let collabMembers: Set<string>;
let users: Record<string, { status: string; isGuestPreview: boolean; isAppReviewDemo: boolean; emailVerified: Date | null; phoneVerifiedAt: Date | null; name: string; username: string }>;
let blocks: Set<string>;
let hiddenPeers: Record<string, string[]>;
let me: string;
let idSeq = 0;
const rateLimit = vi.fn<(name: string, key: string) => Promise<boolean>>();
const notified = vi.fn();

const person = (id: string) => ({ ...users[id], id });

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
  isHiddenUnlocked: async () => false,
}));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: (...args: unknown[]) => notified("activity", ...args) }));
vi.mock("@/lib/push", () => ({ sendPushToUser: (...args: unknown[]) => notified("web", ...args) }));
vi.mock("@/lib/fcm", () => ({ sendFcmActivityToUser: (...args: unknown[]) => notified("fcm", ...args) }));
vi.mock("@/lib/realtime-server", () => ({ notifyBadgeChange: async () => notified("badge"), publishEvents: async () => notified("publish") }));

const ghostView = (g: Ghost, extra: Record<string, unknown> = {}) => ({
  id: g.id,
  userId: g.userId,
  spaceKind: g.spaceKind,
  circleId: g.circleId,
  collabId: g.collabId,
  trackKey: g.trackKey,
  updatedAt: g.updatedAt,
  user: person(g.userId),
  ...extra,
});

vi.mock("@/lib/prisma", () => ({
  prisma: {
    gameGhost: {
      findMany: async ({ where, select }: { where: Record<string, string>; select: Record<string, unknown> }) =>
        ghosts
          .filter((g) => Object.entries(where).every(([k, v]) => (g as Record<string, unknown>)[k] === v))
          .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
          .map((g) =>
            "user" in select
              ? ghostView(g)
              : { ...g, circle: g.circleId ? { name: "Runners" } : null, collab: g.collabId ? { title: "Garden plan" } : null },
          ),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const g = ghosts.find((x) => x.id === where.id);
        return g ? ghostView(g, { inputs: g.inputs, finishTicks: g.finishTicks }) : null;
      },
      upsert: async ({ where, create, update }: { where: { userId_spaceKey_trackKey: { userId: string; spaceKey: string; trackKey: string } }; create: Ghost; update: Partial<Ghost> }) => {
        const k = where.userId_spaceKey_trackKey;
        const found = ghosts.find((g) => g.userId === k.userId && g.spaceKey === k.spaceKey && g.trackKey === k.trackKey);
        const now = new Date(Date.now() + ++idSeq);
        if (found) {
          Object.assign(found, update, { updatedAt: now });
          return { id: found.id };
        }
        const row = { ...create, id: `cghost${String(idSeq).padStart(6, "0")}`, createdAt: now, updatedAt: now };
        ghosts.push(row);
        return { id: row.id };
      },
      deleteMany: async ({ where }: { where: { id: string; userId: string } }) => {
        const before = ghosts.length;
        ghosts = ghosts.filter((g) => !(g.id === where.id && g.userId === where.userId));
        return { count: before - ghosts.length };
      },
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => (users[where.id] ? person(where.id) : null) },
    circleMembership: {
      findUnique: async ({ where }: { where: { userId_circleId: { userId: string; circleId: string } } }) =>
        where.userId_circleId.circleId === CIRCLE && circleMembers.has(where.userId_circleId.userId) ? { circle: { name: "Runners" } } : null,
      findMany: async ({ where }: { where: { userId?: string | { in: string[] }; circleId?: string } }) => {
        if (typeof where.userId === "string") return circleMembers.has(where.userId) ? [{ circle: { id: CIRCLE, name: "Runners" } }] : [];
        const ids = (where.userId as { in: string[] }).in;
        return ids.filter((id) => circleMembers.has(id)).map((userId) => ({ userId }));
      },
    },
    collabParticipant: {
      findUnique: async ({ where }: { where: { userId_collabId: { userId: string; collabId: string } } }) =>
        where.userId_collabId.collabId === COLLAB && collabMembers.has(where.userId_collabId.userId) ? { collab: { title: "Garden plan", authorId: A } } : null,
      findMany: async ({ where }: { where: { userId?: string | { in: string[] }; collabId?: string } }) => {
        if (typeof where.userId === "string") return collabMembers.has(where.userId) ? [{ collab: { id: COLLAB, title: "Garden plan", authorId: A } }] : [];
        const ids = (where.userId as { in: string[] }).in;
        return ids.filter((id) => collabMembers.has(id)).map((userId) => ({ userId }));
      },
    },
    collabBoardPost: { findUnique: async () => ({ authorId: A }) },
  },
}));

const { deleteGhost, getGhostSpaces, listSharedGhosts, loadGhostRace, shareGhost } = await import("@/app/actions/game-ghosts");

const verified = (name: string) => ({ status: "ACTIVE", isGuestPreview: false, isAppReviewDemo: false, emailVerified: new Date(), phoneVerifiedAt: null, name, username: name.toLowerCase() });
const circle = { kind: "CIRCLE" as const, id: CIRCLE };
const collab = { kind: "COLLAB" as const, id: COLLAB };
// Runs driven the way people drive (the board's hold ramp), as the board would send them.
const run = humanRun(getTrack("harbour"), { reactionTicks: 3 });
const otherRun = humanRun(getTrack("harbour"), { reactionTicks: 6, autoThrottle: true });
const ticket = (userId: string, dealId: string, ago = 60 * 60 * 1000) => issueDealTicket(SECRET, { userId, game: "racing", dealId, issuedAt: Date.now() - ago });

async function share(as: string, space: { kind: "CIRCLE" | "COLLAB"; id: string } = circle, inputs = run.stream, dealId = "b01") {
  me = as;
  return shareGhost({ space, track: "harbour", inputs, dealId, ticket: await ticket(as, dealId) });
}

beforeEach(() => {
  ghosts = [];
  circleMembers = new Set([A, B]);
  collabMembers = new Set([A, B]);
  users = { [A]: verified("Ada"), [B]: verified("Bo"), [C]: verified("Cy") };
  blocks = new Set();
  hiddenPeers = {};
  me = A;
  idSeq = 0;
  rateLimit.mockReset().mockResolvedValue(true);
  notified.mockReset();
});

describe("sharing a run", () => {
  it("checks the run and stores its finish as ticks, one per person, space and track, replaced on re-share", async () => {
    const first = await share(A);
    expect(first.error).toBeNull();
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0]).toMatchObject({ userId: A, spaceKind: "CIRCLE", circleId: CIRCLE, collabId: null, spaceKey: `circle:${CIRCLE}`, trackKey: "harbour", finishTicks: run.finishTicks });
    const again = await share(A, circle, otherRun.stream);
    expect(again.error).toBeNull();
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].finishTicks).toBe(otherRun.finishTicks);
    // Another space is another row.
    expect((await share(A, collab)).error).toBeNull();
    expect(ghosts).toHaveLength(2);
    expect(rateLimit).toHaveBeenCalledWith("gameGhostShare", A);
    expect(notified).not.toHaveBeenCalled();
  });

  it("is refused for a space the person isn't a member of", async () => {
    expect((await share(C)).error).toBe("unavailable");
    expect(ghosts).toHaveLength(0);
  });

  it("needs a ticket for that track, this person, old enough for the run's ticks", async () => {
    me = A;
    // A solo deal of another level is another track.
    expect((await shareGhost({ space: circle, track: "harbour", inputs: run.stream, dealId: "i01", ticket: await ticket(A, "i01") })).error).toBe("invalid");
    expect((await shareGhost({ space: circle, track: "harbour", inputs: run.stream, dealId: "track:quarry", ticket: await ticket(A, "track:quarry") })).error).toBe("invalid");
    expect((await shareGhost({ space: circle, track: "harbour", inputs: run.stream, dealId: "b01", ticket: await ticket(B, "b01") })).error).toBe("check_failed");
    const floor = DEAL_MIN_PLAY_MS + run.finishTicks! * DEAL_MS_PER_STEP.racing;
    expect((await shareGhost({ space: circle, track: "harbour", inputs: run.stream, dealId: "b01", ticket: await ticket(A, "b01", floor - 4000) })).error).toBe("check_failed");
    // A race against someone's shared run ("track:<key>") is a ticket for that track too.
    expect((await shareGhost({ space: circle, track: "harbour", inputs: run.stream, dealId: "track:harbour", ticket: await ticket(A, "track:harbour") })).error).toBeNull();
  });

  it("refuses an unfinished, malformed or oversized run", async () => {
    expect((await share(A, circle, "k600")).error).toBe("not_finished");
    for (const bad of ["", "jj", "j1", "x", "jk".repeat(RACING_MAX_STREAM_CHARS / 2 + 1)]) expect((await share(A, circle, bad)).error, bad.slice(0, 10)).toBe("invalid");
    expect(ghosts).toHaveLength(0);
  });

  it("refuses an assisted run, and steering no board makes, before saving anything", async () => {
    const assisted = driveRun(getTrack("harbour"), ASSIST_DRIVER);
    expect((await share(A, circle, assisted.stream)).error).toBe("assisted");
    const random = Array.from({ length: 900 }, (_, i) => String.fromCharCode(97 + (i % 2 === 0 ? 10 : 13))).join("");
    expect((await share(A, circle, random)).error).toBe("check_failed");
    expect(ghosts).toHaveLength(0);
  });

  it("stops at the limiter", async () => {
    rateLimit.mockResolvedValue(false);
    expect((await share(A)).error).toBe("rate_limited");
  });
});

describe("listing and racing shared runs", () => {
  it("lists a space's runs for members only, with no time in the list", async () => {
    await share(A);
    me = B;
    const res = await listSharedGhosts({ space: circle });
    expect(res.error).toBeNull();
    if (res.error) return;
    expect(res.ghosts).toHaveLength(1);
    expect(res.ghosts[0]).toEqual({ id: ghosts[0].id, trackKey: "harbour", owner: { id: A, name: "Ada", username: "ada" }, mine: false, sharedAt: ghosts[0].updatedAt.toISOString() });
    expect(JSON.stringify(res)).not.toMatch(/finishTicks|inputs|status|email/);
    me = C;
    expect((await listSharedGhosts({ space: circle })).error).toBe("unavailable");
  });

  it("races a run: its stream, its finish ticks and a ticket for that track", async () => {
    await share(A);
    me = B;
    const res = await loadGhostRace({ ghostId: ghosts[0].id });
    expect(res.error).toBeNull();
    if (res.error) return;
    expect(res.ghost.inputs).toBe(run.stream);
    expect(res.ghost.finishTicks).toBe(run.finishTicks);
    expect(res.dealId).toBe("track:harbour");
    expect(res.ticket.length).toBeGreaterThan(20);
    expect(notified).not.toHaveBeenCalled();
  });

  it("hides runs across a block, both ways, and refuses racing them", async () => {
    await share(A);
    blocks.add(`${B}|${A}`);
    me = B;
    const list = await listSharedGhosts({ space: circle });
    expect(list.error === null && list.ghosts).toEqual([]);
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("not_found");
    blocks = new Set([`${A}|${B}`]);
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("not_found");
  });

  it("hides the run of an owner who left the space, or whose account is inactive, unverified or a guest", async () => {
    await share(A);
    me = B;
    circleMembers.delete(A);
    expect((await listSharedGhosts({ space: circle })).error === null).toBe(true);
    expect(((await listSharedGhosts({ space: circle })) as { ghosts: unknown[] }).ghosts).toEqual([]);
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("not_found");
    circleMembers.add(A);
    for (const change of [{ status: "SUSPENDED" }, { emailVerified: null }, { isGuestPreview: true }, { isAppReviewDemo: true }]) {
      users[A] = { ...verified("Ada"), ...change };
      expect(((await listSharedGhosts({ space: circle })) as { ghosts: unknown[] }).ghosts, JSON.stringify(change)).toEqual([]);
      expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("not_found");
    }
  });

  it("refuses a racer who left the space, and keeps a hidden-chat peer's run behind the PIN", async () => {
    await share(A);
    me = B;
    circleMembers.delete(B);
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("not_found");
    circleMembers.add(B);
    hiddenPeers[B] = [A];
    expect(((await listSharedGhosts({ space: circle })) as { ghosts: unknown[] }).ghosts).toEqual([]);
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("hidden_locked");
  });

  it("answers outdated for a stored run that no longer replays to its finish", async () => {
    await share(A);
    ghosts[0].finishTicks += 1;
    me = B;
    expect((await loadGhostRace({ ghostId: ghosts[0].id })).error).toBe("outdated");
  });
});

describe("your own shared runs", () => {
  it("lists them with their space, even after leaving it, and lets only the owner delete", async () => {
    await share(A);
    await share(A, collab);
    me = A;
    circleMembers.delete(A);
    const spaces = await getGhostSpaces();
    expect(spaces.error).toBeNull();
    if (spaces.error) return;
    expect(spaces.mine.map((g) => g.space.kind).sort()).toEqual(["CIRCLE", "COLLAB"]);
    me = B;
    expect((await deleteGhost({ ghostId: ghosts[0].id })).error).toBe("not_found");
    expect(ghosts).toHaveLength(2);
    me = A;
    expect((await deleteGhost({ ghostId: ghosts[0].id })).error).toBeNull();
    expect(ghosts).toHaveLength(1);
    expect(rateLimit).toHaveBeenCalledWith("gameGhostManage", A);
  });

  it("validates ids", async () => {
    me = A;
    expect((await deleteGhost({ ghostId: "not a cuid" })).error).toBe("invalid");
    expect((await loadGhostRace({ ghostId: "../x" })).error).toBe("invalid");
    expect((await listSharedGhosts({ space: { kind: "CIRCLE", id: "x" } })).error).toBe("invalid");
  });
});
