import { beforeEach, describe, expect, it, vi } from "vitest";

// notifyCircleJoined (src/lib/circle-join-notify.ts): who hears that someone joined a Circle, with which notice, once
// per 24h per joiner and admin, under a lock, and never failing the join.

const OWNER = "cowner00000001";
const COADMIN = "ccoadmin000001";
const COADMIN2 = "ccoadmin000002";
const JOINER = "cjoiner0000001";
const CIRCLE = { id: "ccircle0000001", slug: "runners", createdById: OWNER };

let moderators: { userId: string }[] = [];
let activeIds: string[] = [];
let blockedIds: string[] = [];
let recentRecipientIds: string[] = [];
let contentViewers: ((ids: readonly string[]) => string[]) | null = null;
const created: { recipientId: string; actorId: string; type: string; circleId: string }[] = [];
const executeRaw = vi.fn();
const recentFindMany = vi.fn();
const pushOne = vi.fn();
const pushMany = vi.fn();
const badge = vi.fn();
const captureError = vi.fn();

vi.mock("@/lib/prisma", () => {
  const tx = {
    $executeRaw: (...a: unknown[]) => executeRaw(...a),
    notification: {
      findMany: async (a: unknown) => {
        recentFindMany(a);
        return recentRecipientIds.map((recipientId) => ({ recipientId }));
      },
      createMany: async ({ data }: { data: typeof created }) => {
        created.push(...data);
        return { count: data.length };
      },
    },
  };
  return {
    prisma: {
      circleMembership: { findMany: async () => moderators },
      user: {
        findMany: async ({ where }: { where: { id: { in: string[] }; status: string } }) =>
          where.id.in.filter((id) => activeIds.includes(id)).map((id) => ({ id })),
      },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});
vi.mock("@/lib/blocks", () => ({ getBlockedEitherWayIds: async () => new Set(blockedIds) }));
vi.mock("@/lib/circle-permissions", () => ({
  filterCircleContentViewers: async (_circleId: string, ids: readonly string[]) =>
    contentViewers ? contentViewers(ids) : [...ids],
}));
vi.mock("@/lib/notify-push", () => ({
  pushActivityNotification: (...a: unknown[]) => pushOne(...a),
  pushActivityNotificationToMany: (...a: unknown[]) => pushMany(...a),
}));
vi.mock("@/lib/realtime-server", () => ({ notifyBadgeChange: (...a: unknown[]) => badge(...a) }));
vi.mock("@/lib/error-tracking", () => ({ captureError: (...a: unknown[]) => captureError(...a) }));

const { notifyCircleJoined, planCircleJoinNotices, circleJoinNoticeLockKey, CIRCLE_JOIN_NOTICE_REPEAT_MS } =
  await import("./circle-join-notify");

const joiner = { id: JOINER, name: "Ada" };

beforeEach(() => {
  vi.clearAllMocks();
  moderators = [{ userId: COADMIN }];
  activeIds = [OWNER, COADMIN, COADMIN2, JOINER];
  blockedIds = [];
  recentRecipientIds = [];
  contentViewers = null;
  created.length = 0;
});

describe("planCircleJoinNotices", () => {
  const base = { adminIds: [OWNER, COADMIN], joinerId: JOINER, blockedIds: [], eligibleIds: [OWNER, COADMIN] };

  it("tells the creator and co-admins, never the joiner", () => {
    expect(planCircleJoinNotices({ ...base, adminIds: [OWNER, COADMIN, JOINER], eligibleIds: [OWNER, COADMIN, JOINER] })).toEqual([
      { recipientId: OWNER, type: "CIRCLE_JOINED" },
      { recipientId: COADMIN, type: "CIRCLE_JOINED" },
    ]);
  });

  it("gives the inviter CIRCLE_INVITE_ACCEPTED instead, and the approver nothing", () => {
    expect(planCircleJoinNotices({ ...base, inviterId: COADMIN })).toEqual([
      { recipientId: OWNER, type: "CIRCLE_JOINED" },
      { recipientId: COADMIN, type: "CIRCLE_INVITE_ACCEPTED" },
    ]);
    expect(planCircleJoinNotices({ ...base, approverId: OWNER })).toEqual([{ recipientId: COADMIN, type: "CIRCLE_JOINED" }]);
  });

  it("leaves out anyone blocked either way, not eligible, or already told", () => {
    expect(planCircleJoinNotices({ ...base, blockedIds: [OWNER] })).toEqual([{ recipientId: COADMIN, type: "CIRCLE_JOINED" }]);
    expect(planCircleJoinNotices({ ...base, eligibleIds: [OWNER] })).toEqual([{ recipientId: OWNER, type: "CIRCLE_JOINED" }]);
    expect(planCircleJoinNotices({ ...base, alreadyNotifiedIds: [OWNER, COADMIN] })).toEqual([]);
  });
});

describe("notifyCircleJoined", () => {
  it("writes a bell row, pushes and refreshes the badge of the creator and each current co-admin", async () => {
    moderators = [{ userId: COADMIN }, { userId: COADMIN2 }];
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(created).toEqual([
      { recipientId: OWNER, actorId: JOINER, type: "CIRCLE_JOINED", circleId: CIRCLE.id },
      { recipientId: COADMIN, actorId: JOINER, type: "CIRCLE_JOINED", circleId: CIRCLE.id },
      { recipientId: COADMIN2, actorId: JOINER, type: "CIRCLE_JOINED", circleId: CIRCLE.id },
    ]);
    expect(pushMany).toHaveBeenCalledWith([OWNER, COADMIN, COADMIN2], "CIRCLE_JOINED", "Ada", "/circles/runners");
    expect(pushOne).not.toHaveBeenCalled();
    expect(badge.mock.calls.map((c) => c[0])).toEqual([OWNER, COADMIN, COADMIN2]);
  });

  it("pushes the inviter CIRCLE_INVITE_ACCEPTED and everyone else CIRCLE_JOINED, once each", async () => {
    await notifyCircleJoined({ circle: CIRCLE, joiner, inviterId: COADMIN });
    expect(created.map((n) => [n.recipientId, n.type])).toEqual([
      [OWNER, "CIRCLE_JOINED"],
      [COADMIN, "CIRCLE_INVITE_ACCEPTED"],
    ]);
    expect(pushOne).toHaveBeenCalledWith(COADMIN, "CIRCLE_INVITE_ACCEPTED", "Ada", "/circles/runners");
    expect(pushMany).toHaveBeenCalledWith([OWNER], "CIRCLE_JOINED", "Ada", "/circles/runners");
  });

  it("tells the admin who approved the request nothing", async () => {
    await notifyCircleJoined({ circle: CIRCLE, joiner, approverId: OWNER });
    expect(created.map((n) => n.recipientId)).toEqual([COADMIN]);
  });

  it("never alerts a site admin for being one: only the creator and co-admins are asked for", async () => {
    moderators = [];
    await notifyCircleJoined({ circle: { ...CIRCLE, createdById: OWNER }, joiner });
    expect(created.map((n) => n.recipientId)).toEqual([OWNER]);
  });

  it("skips anyone blocked either way, inactive accounts, and non-members of a PRIVATE Circle", async () => {
    moderators = [{ userId: COADMIN }, { userId: COADMIN2 }];
    blockedIds = [COADMIN];
    activeIds = [OWNER, COADMIN, JOINER];
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(created.map((n) => n.recipientId)).toEqual([OWNER]);

    created.length = 0;
    blockedIds = [];
    activeIds = [OWNER, COADMIN, COADMIN2];
    contentViewers = (ids) => ids.filter((id) => id !== OWNER);
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(created.map((n) => n.recipientId)).toEqual([COADMIN, COADMIN2]);
  });

  it("doesn't tell an admin again about the same joiner within 24h (a leave and rejoin loop)", async () => {
    recentRecipientIds = [OWNER];
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(created.map((n) => n.recipientId)).toEqual([COADMIN]);
    const where = recentFindMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      actorId: JOINER,
      circleId: CIRCLE.id,
      type: { in: ["CIRCLE_JOINED", "CIRCLE_INVITE_ACCEPTED"] },
    });
    expect(Date.now() - where.createdAt.gt.getTime()).toBeGreaterThanOrEqual(CIRCLE_JOIN_NOTICE_REPEAT_MS - 1000);

    vi.clearAllMocks();
    created.length = 0;
    recentRecipientIds = [OWNER, COADMIN];
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(created).toEqual([]);
    expect(pushMany).not.toHaveBeenCalled();
    expect(badge).not.toHaveBeenCalled();
  });

  it("checks and writes under a lock per Circle and joiner", async () => {
    await notifyCircleJoined({ circle: CIRCLE, joiner });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(executeRaw.mock.calls[0].slice(1)).toEqual([circleJoinNoticeLockKey(CIRCLE.id, JOINER)]);
  });

  it("never throws: a failure is logged and the join stands", async () => {
    executeRaw.mockRejectedValueOnce(new Error("db down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(notifyCircleJoined({ circle: CIRCLE, joiner })).resolves.toBeUndefined();
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(pushMany).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
