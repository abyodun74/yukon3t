import { beforeEach, describe, expect, it, vi } from "vitest";

// loadCircleMembers (actions/circles.ts): "Load more" on a Circle's member lists. Same rule as the Circle page: the
// viewer must see the Circle's content (a PRIVATE Circle only its members, site admins included) and be a member or
// the owner; channel access flags only for a Circle admin and only for a channel of this Circle.

const ME = "cme00000000001";
const CIRCLE = "ccircle0000001";
const CHANNEL = "cchannel000001";
const OTHER_CHANNEL = "cchannel000002";

let user = { id: ME, email: "me@example.com", isAdmin: false };
let membership: { role: string } | null = { role: "MEMBER" };
let circle: {
  id: string;
  createdById: string;
  visibility: "PUBLIC" | "PRIVATE";
  slug?: string;
  parentId?: string | null;
} | null;
const membershipFindMany = vi.fn();
const channelMembershipFindMany = vi.fn();
const channelFindUnique = vi.fn();
const rateLimit = vi.fn<(name?: string) => Promise<boolean>>(async () => true);
const membershipCreateMany = vi.fn();
const inviteFindFirst = vi.fn();
const inviteFindUnique = vi.fn();
const inviteUpdateMany = vi.fn();
const inviteDeleteMany = vi.fn();
const notifyCircleJoined = vi.fn();
const notifySubscribers = vi.fn();
let blocked = false;
const inviteFindMany = vi.fn();
const inviteCreateManyAndReturn = vi.fn();
const joinRequestFindMany = vi.fn();
const joinRequestDeleteMany = vi.fn();
const notificationCreateMany = vi.fn();
const notificationDeleteMany = vi.fn();
const circleUpdate = vi.fn();
const circleFindMany = vi.fn();
const circleUpdateMany = vi.fn();
const pushActivityNotification = vi.fn();
const updateCircleEmbedding = vi.fn();
const advisoryLock = vi.fn();
// What ran, in order, and whether inside the transaction: the privacy race tests read it.
let events: string[] = [];
let inTransaction = false;
let circleReread: (() => { visibility: "PUBLIC" | "PRIVATE" } | null) | null = null;

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({ requireUser: async () => user, requireVerifiedUser: async () => user }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string) => rateLimit(name) }));
vi.mock("@/lib/device-id", () => ({ getDeviceId: async () => null, getDeviceLabel: async () => "test" }));
vi.mock("@/lib/device-trust", () => ({ evaluateDevice: vi.fn(), trustDevice: vi.fn(), touchKnownDevice: vi.fn() }));
vi.mock("@/lib/device-challenge", () => ({ createDeviceChallenge: vi.fn(), verifyDeviceChallenge: vi.fn() }));
vi.mock("@/lib/moderation", () => ({
  moderateText: vi.fn(async () => ({ allowed: true })),
  moderateImage: vi.fn(),
  moderateMediaChecks: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({
  MEDIA_LIMITS: {},
  HIVE_VIDEO_MODERATION_MAX_SECONDS: 60,
  VIDEO_INSTANT_PUBLISH_MAX_SECONDS: 600,
}));
vi.mock("@/lib/circle-permissions", () => ({
  isCircleAdmin: (c: { createdById: string }, m: { role: string } | null, u: { id: string; isAdmin: boolean }) =>
    c.createdById === u.id || m?.role === "MODERATOR" || u.isAdmin,
  getCircleMembership: async () => membership,
}));
vi.mock("@/lib/cloudflare-stream", () => ({ isStreamConfigured: () => false, createStreamCopy: vi.fn() }));
vi.mock("@/lib/feed-category", () => ({ classifyPostCategory: vi.fn() }));
vi.mock("@/lib/post-created", () => ({ afterPostCreated: vi.fn() }));
vi.mock("@/lib/notify-subscribers", () => ({ notifySubscribers: (...a: unknown[]) => notifySubscribers(...a) }));
vi.mock("@/lib/circle-join-notify", () => ({ notifyCircleJoined: (...a: unknown[]) => notifyCircleJoined(...a) }));
vi.mock("@/lib/embeddings", () => ({
  updateCircleEmbedding: (...a: unknown[]) => {
    events.push(`embedding${inTransaction ? ":tx" : ""}`);
    return updateCircleEmbedding(...a);
  },
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: vi.fn(), notifyBadgeChange: vi.fn() }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: (...a: unknown[]) => pushActivityNotification(...a) }));
// Who can be invited is lib/circle-invite.ts's (tested there); here everyone named is eligible.
vi.mock("@/lib/circle-invite-data", () => ({
  inviterStandingSelect: () => ({ select: { id: true } }),
  loadCircleInviteExclusions: async (_c: unknown, inviterId: string, ids: string[]) => ({
    inviterId,
    connectionIds: ids,
    memberIds: [],
    blockedIds: [],
    hiddenPeerIds: [],
    statusById: new Map(ids.map((id) => [id, "ACTIVE"])),
  }),
}));
vi.mock("@/lib/blocks", () => ({ isBlockedWithAny: async () => blocked }));
vi.mock("@/lib/error-tracking", () => ({ captureError: vi.fn() }));
function logged<A>(name: string, fn: (a: A) => unknown) {
  return (a: A) => {
    events.push(`${name}${inTransaction ? ":tx" : ""}`);
    return fn(a);
  };
}
vi.mock("@/lib/prisma", () => {
  const prisma = {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      inTransaction = true;
      events.push("begin");
      try {
        return await fn(prisma);
      } finally {
        inTransaction = false;
        events.push("commit");
      }
    },
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      events.push(`lock:${String(values[0])}`);
      return advisoryLock(strings.join("?"), ...values);
    },
    circle: {
      // Inside the transaction (under the access lock) the Circle is read again, as it is then.
      findUnique: async () => (inTransaction && circleReread ? circleReread() : circle),
      findMany: logged("circle.findMany", (a: unknown) => circleFindMany(a)),
      update: logged("circle.update", (a: unknown) => circleUpdate(a)),
      updateMany: logged("circle.updateMany", (a: unknown) => circleUpdateMany(a)),
    },
    channel: { findUnique: (a: unknown) => channelFindUnique(a) },
    circleMembership: {
      findMany: (a: unknown) => membershipFindMany(a),
      findUnique: async () => null,
      createMany: logged("membership.createMany", (a: unknown) => membershipCreateMany(a)),
    },
    circleInvite: {
      findFirst: (a: unknown) => inviteFindFirst(a),
      findUnique: (a: unknown) => inviteFindUnique(a),
      updateMany: logged("invite.updateMany", (a: unknown) => inviteUpdateMany(a)),
      deleteMany: logged("invite.deleteMany", (a: unknown) => inviteDeleteMany(a)),
      findMany: (a: unknown) => inviteFindMany(a),
      createManyAndReturn: logged("invite.createManyAndReturn", (a: unknown) => inviteCreateManyAndReturn(a)),
    },
    circleJoinRequest: {
      updateMany: async () => ({ count: 0 }),
      findMany: (a: unknown) => joinRequestFindMany(a),
      deleteMany: (a: unknown) => joinRequestDeleteMany(a),
    },
    notification: {
      deleteMany: logged("notification.deleteMany", (a: unknown) => notificationDeleteMany(a)),
      createMany: logged("notification.createMany", (a: unknown) => notificationCreateMany(a)),
    },
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, status: "ACTIVE" }) },
    channelMembership: { findMany: (a: unknown) => channelMembershipFindMany(a) },
  };
  return { prisma };
});

const { loadCircleMembers, joinCircle, respondToCircleInvite, inviteToCircle, updateCircleDetails } = await import(
  "@/app/actions/circles"
);

function rows(from: number, count: number) {
  return Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return {
      id: `cm${String(n).padStart(10, "0")}`,
      joinedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)),
      role: n === 1 ? "OWNER" : "MEMBER",
      user: { id: `cu${String(n).padStart(10, "0")}`, name: `User ${n}`, username: null, avatarUrl: null },
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  events = [];
  inTransaction = false;
  circleReread = null;
  user = { id: ME, email: "me@example.com", isAdmin: false };
  membership = { role: "MEMBER" };
  circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC" };
  membershipFindMany.mockResolvedValue(rows(1, 51));
  channelMembershipFindMany.mockResolvedValue([]);
  channelFindUnique.mockResolvedValue({ circleId: CIRCLE });
  membershipCreateMany.mockResolvedValue({ count: 1 });
  inviteFindFirst.mockResolvedValue(null);
  inviteUpdateMany.mockResolvedValue({ count: 1 });
  inviteDeleteMany.mockResolvedValue({ count: 1 });
  blocked = false;
  inviteFindMany.mockResolvedValue([]);
  inviteCreateManyAndReturn.mockImplementation(async ({ data }: { data: { inviteeId: string }[] }) =>
    data.map((d) => ({ inviteeId: d.inviteeId })),
  );
  joinRequestFindMany.mockResolvedValue([]);
  joinRequestDeleteMany.mockResolvedValue({ count: 0 });
  notificationCreateMany.mockResolvedValue({ count: 0 });
  notificationDeleteMany.mockResolvedValue({ count: 0 });
  circleUpdate.mockResolvedValue({});
  circleFindMany.mockResolvedValue([]);
  circleUpdateMany.mockResolvedValue({ count: 0 });
});

describe("loadCircleMembers", () => {
  it("returns a page of 50 with a cursor to the next, selecting only the user fields the lists show", async () => {
    const result = await loadCircleMembers({ circleId: CIRCLE });
    expect(result.error).toBeNull();
    if (result.error !== null) return;
    expect(result.members).toHaveLength(50);
    expect(result.members[0]).toEqual({
      membershipId: "cm0000000001",
      joinedAt: "2026-01-01T00:00:01.000Z",
      role: "OWNER",
      user: { id: "cu0000000001", name: "User 1", username: null, avatarUrl: null },
    });
    expect(result.nextCursor).toEqual({ joinedAt: "2026-01-01T00:00:50.000Z", id: "cm0000000050" });
    const query = membershipFindMany.mock.calls[0][0];
    expect(query.take).toBe(51);
    expect(query.select.user).toEqual({ select: { id: true, name: true, username: true, avatarUrl: true } });
    expect(channelMembershipFindMany).not.toHaveBeenCalled();
  });

  it("continues after the cursor and ends the list", async () => {
    membershipFindMany.mockResolvedValue(rows(51, 3));
    const cursor = { joinedAt: "2026-01-01T00:00:50.000Z", id: "cm0000000050" };
    const result = await loadCircleMembers({ circleId: CIRCLE, cursor });
    expect(result.error === null && result.members.length).toBe(3);
    expect(result.error === null && result.nextCursor).toBeNull();
    expect(membershipFindMany.mock.calls[0][0].where).toEqual({
      circleId: CIRCLE,
      OR: [
        { joinedAt: { gt: new Date(cursor.joinedAt) } },
        { joinedAt: new Date(cursor.joinedAt), id: { gt: cursor.id } },
      ],
    });
  });

  it("lists nobody for a non-member of a PUBLIC Circle, as the page does", async () => {
    membership = null;
    const result = await loadCircleMembers({ circleId: CIRCLE });
    expect(result).toEqual({ error: null, members: [], nextCursor: null });
    expect(membershipFindMany).not.toHaveBeenCalled();
  });

  it("never opens a PRIVATE Circle to a non-member, site admins and its creator included", async () => {
    circle = { id: CIRCLE, createdById: ME, visibility: "PRIVATE" };
    membership = null;
    user = { ...user, isAdmin: true };
    const result = await loadCircleMembers({ circleId: CIRCLE, channelId: CHANNEL });
    expect(result).toEqual({ error: null, members: [], nextCursor: null });
    expect(membershipFindMany).not.toHaveBeenCalled();
  });

  it("lists a PRIVATE Circle's members to a member", async () => {
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PRIVATE" };
    const result = await loadCircleMembers({ circleId: CIRCLE });
    expect(result.error === null && result.members.length).toBe(50);
  });

  it("adds channel access flags for a Circle admin, for this Circle's channel only", async () => {
    membership = { role: "MODERATOR" };
    membershipFindMany.mockResolvedValue(rows(1, 3));
    channelMembershipFindMany.mockResolvedValue([{ userId: "cu0000000002" }]);
    const result = await loadCircleMembers({ circleId: CIRCLE, channelId: CHANNEL });
    expect(result.error === null && result.members.map((m) => m.hasChannelAccess)).toEqual([false, true, false]);
    expect(channelMembershipFindMany.mock.calls[0][0].where).toEqual({
      channelId: CHANNEL,
      userId: { in: ["cu0000000001", "cu0000000002", "cu0000000003"] },
    });

    channelMembershipFindMany.mockClear();
    channelFindUnique.mockResolvedValue({ circleId: "cothercircle01" });
    const elsewhere = await loadCircleMembers({ circleId: CIRCLE, channelId: OTHER_CHANNEL });
    expect(elsewhere.error === null && elsewhere.members.every((m) => m.hasChannelAccess === undefined)).toBe(true);
    expect(channelMembershipFindMany).not.toHaveBeenCalled();
  });

  it("gives a plain member no channel access flags", async () => {
    const result = await loadCircleMembers({ circleId: CIRCLE, channelId: CHANNEL });
    expect(result.error === null && result.members.every((m) => m.hasChannelAccess === undefined)).toBe(true);
    expect(channelFindUnique).not.toHaveBeenCalled();
  });

  it("refuses bad input, unknown Circles and a client over its limit", async () => {
    expect(await loadCircleMembers({ circleId: "not a cuid" })).toEqual({ error: "invalid" });
    expect(await loadCircleMembers({ circleId: CIRCLE, cursor: { joinedAt: "yesterday", id: "x" } })).toEqual({
      error: "invalid",
    });
    circle = null;
    expect(await loadCircleMembers({ circleId: CIRCLE })).toEqual({ error: "not_found" });
    rateLimit.mockResolvedValueOnce(false);
    expect(await loadCircleMembers({ circleId: CIRCLE })).toEqual({ error: "rate_limited" });
  });
});

// Joining notifies the Circle's creator and co-admins (notifyCircleJoined, tested in lib/circle-join-notify.test.ts):
// once per new membership, never for a repeat, and every join is rate limited.
describe("joinCircle and accepting an invite notify the Circle's admins", () => {
  const ada = { id: ME, name: "Ada" };

  it("a PUBLIC join adds the member and tells the admins once", async () => {
    user = { ...user, name: "Ada" } as typeof user;
    const result = await joinCircle(CIRCLE);
    expect(result.error).toBeNull();
    expect(membershipCreateMany).toHaveBeenCalledWith({ data: [{ userId: ME, circleId: CIRCLE }], skipDuplicates: true });
    expect(notifyCircleJoined).toHaveBeenCalledTimes(1);
    expect(notifyCircleJoined).toHaveBeenCalledWith({
      circle: { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC" },
      joiner: ada,
    });
    expect(notifySubscribers).toHaveBeenCalledWith(ME, "SUBSCRIPTION_CIRCLE_JOINED", { circleId: CIRCLE });
  });

  it("tells nobody when the membership already existed (a double tap, a racing second join)", async () => {
    membershipCreateMany.mockResolvedValue({ count: 0 });
    expect((await joinCircle(CIRCLE)).error).toBeNull();
    expect(notifyCircleJoined).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("is rate limited before anything is written", async () => {
    rateLimit.mockResolvedValueOnce(false);
    expect(await joinCircle(CIRCLE)).toEqual({ error: "rate_limited", requested: false });
    expect(rateLimit).toHaveBeenCalledWith("circleJoin");
    expect(membershipCreateMany).not.toHaveBeenCalled();
    expect(notifyCircleJoined).not.toHaveBeenCalled();
  });

  it("accepting an invite tells the inviter as an accepted invite, and a PRIVATE one is never announced to subscribers", async () => {
    user = { ...user, name: "Ada" } as typeof user;
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PRIVATE" };
    membership = { role: "MODERATOR" };
    inviteFindUnique.mockResolvedValue({
      id: "cinvite0000001",
      inviteeId: ME,
      inviterId: "ccoadmin000001",
      circle: { id: CIRCLE, slug: "runners", visibility: "PRIVATE", createdById: "cowner00000001" },
    });
    expect(await respondToCircleInvite("cinvite0000001", true)).toEqual({ error: null });
    expect(notifyCircleJoined).toHaveBeenCalledWith({
      circle: { id: CIRCLE, slug: "runners", visibility: "PRIVATE", createdById: "cowner00000001" },
      joiner: ada,
      inviterId: "ccoadmin000001",
    });
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("accepting is rate limited like a join; declining isn't", async () => {
    rateLimit.mockResolvedValueOnce(false);
    expect(await respondToCircleInvite("cinvite0000001", true)).toEqual({ error: "rate_limited" });
    expect(inviteFindUnique).not.toHaveBeenCalled();
    rateLimit.mockClear();
    inviteFindUnique.mockResolvedValue({
      id: "cinvite0000001",
      inviteeId: ME,
      inviterId: "ccoadmin000001",
      circle: { id: CIRCLE, slug: "runners", visibility: "PRIVATE", createdById: "cowner00000001" },
    });
    expect(await respondToCircleInvite("cinvite0000001", false)).toEqual({ error: null });
    expect(rateLimit).not.toHaveBeenCalled();
    expect(notifyCircleJoined).not.toHaveBeenCalled();
  });
});

// Invitations to PUBLIC Circles: the owner and co-admins invite there too, joining answers the invite (the inviter is
// told it was accepted, once), and a privacy change never turns a public-Circle invite into a way into a private one.
describe("invites to a PUBLIC Circle", () => {
  const INVITER = "ccoadmin000001";
  const INVITEE = "cinvitee000001";
  const ada = { id: ME, name: "Ada" };
  const pendingInvite = { id: "cinvite0000001", inviterId: INVITER };

  beforeEach(() => {
    user = { ...user, name: "Ada" } as typeof user;
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC", slug: "runners", parentId: null };
  });

  it("lets the owner or a co-admin invite connections, and never a plain member or a site admin as such", async () => {
    const fd = new FormData();
    fd.append("inviteeIds", INVITEE);
    membership = { role: "MODERATOR" };
    expect(await inviteToCircle(CIRCLE, fd)).toEqual({ error: null, invited: 1, approved: 0, skipped: 0 });
    expect(inviteCreateManyAndReturn.mock.calls[0][0].data).toEqual([
      { circleId: CIRCLE, inviterId: ME, inviteeId: INVITEE },
    ]);
    expect(notificationCreateMany.mock.calls[0][0].data).toEqual([
      { recipientId: INVITEE, actorId: ME, type: "CIRCLE_INVITE", circleId: CIRCLE },
    ]);
    expect(pushActivityNotification).toHaveBeenCalledWith(INVITEE, "CIRCLE_INVITE", "Ada", "/circles/runners");

    membership = { role: "MEMBER" };
    expect(await inviteToCircle(CIRCLE, fd)).toEqual({ error: "forbidden" });
    user = { ...user, isAdmin: true };
    membership = null;
    expect(await inviteToCircle(CIRCLE, fd)).toEqual({ error: "forbidden" });
  });

  it("joining accepts a standing invite: the inviter is told it was accepted, nobody twice", async () => {
    membership = { role: "MODERATOR" };
    inviteFindFirst.mockResolvedValue(pendingInvite);
    expect((await joinCircle(CIRCLE)).error).toBeNull();
    expect(inviteUpdateMany).toHaveBeenCalledTimes(1);
    expect(inviteUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: pendingInvite.id, inviteeId: ME, status: "PENDING", inviterId: INVITER },
      data: { status: "ACCEPTED" },
    });
    expect(notifyCircleJoined).toHaveBeenCalledTimes(1);
    expect(notifyCircleJoined).toHaveBeenCalledWith({ circle, joiner: ada, inviterId: INVITER });
    // A PUBLIC Circle's new member is announced to their subscribers as any public join is.
    expect(notifySubscribers).toHaveBeenCalledWith(ME, "SUBSCRIPTION_CIRCLE_JOINED", { circleId: CIRCLE });
  });

  it("the invite banner's Accept on a PUBLIC Circle is the same join", async () => {
    membership = { role: "MODERATOR" };
    inviteFindUnique.mockResolvedValue({
      id: pendingInvite.id,
      inviteeId: ME,
      inviterId: INVITER,
      circle: { id: CIRCLE, slug: "runners", visibility: "PUBLIC", createdById: "cowner00000001" },
    });
    inviteFindFirst.mockResolvedValue(pendingInvite);
    expect(await respondToCircleInvite(pendingInvite.id, true)).toEqual({ error: null });
    expect(notifyCircleJoined).toHaveBeenCalledTimes(1);
    expect(notifyCircleJoined.mock.calls[0][0]).toMatchObject({ joiner: ada, inviterId: INVITER });
  });

  it("an invite that can't be accepted (blocked with the inviter or owner) still lets them join plainly, without an inviter notice", async () => {
    membership = { role: "MODERATOR" };
    blocked = true;
    inviteFindFirst.mockResolvedValue(pendingInvite);
    expect((await joinCircle(CIRCLE)).error).toBeNull();
    expect(membershipCreateMany).toHaveBeenCalledTimes(1);
    expect(notifyCircleJoined).toHaveBeenCalledWith({ circle, joiner: ada });
    // The leftover invite is answered by the join, so the admins' list doesn't show a member as invited.
    expect(inviteUpdateMany).toHaveBeenCalledWith({
      where: { circleId: CIRCLE, inviteeId: ME, status: "PENDING" },
      data: { status: "ACCEPTED", respondedAt: expect.any(Date) },
    });
  });

  it("a PRIVATE Circle still can't be joined without a standing invite", async () => {
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PRIVATE", slug: "runners", parentId: null };
    expect(await joinCircle(CIRCLE)).toEqual({ error: "not_found", requested: false });
    expect(membershipCreateMany).not.toHaveBeenCalled();
    blocked = true;
    membership = { role: "MODERATOR" };
    inviteFindFirst.mockResolvedValue(pendingInvite);
    expect(await joinCircle(CIRCLE)).toEqual({ error: "unavailable", requested: false });
    expect(membershipCreateMany).not.toHaveBeenCalled();
    expect(notifyCircleJoined).not.toHaveBeenCalled();
  });

  function detailsForm(visibility: "PUBLIC" | "PRIVATE") {
    const fd = new FormData();
    fd.append("name", "Runners");
    fd.append("description", "People who like running together");
    fd.append("category", "Sports");
    fd.append("visibility", visibility);
    return fd;
  }

  it("going PRIVATE withdraws pending invites (and their bell rows), its sub-circles' too", async () => {
    membership = { role: "OWNER" };
    user = { ...user, id: "cowner00000001" };
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC", slug: "runners", parentId: null };
    circleFindMany.mockResolvedValue([{ id: "csub0000000001", slug: "runners-sub" }]);
    inviteFindMany.mockResolvedValue([
      { id: "cinvite0000001", circleId: CIRCLE, inviteeId: INVITEE },
      { id: "cinvite0000002", circleId: "csub0000000001", inviteeId: ME },
    ]);
    expect(await updateCircleDetails(CIRCLE, detailsForm("PRIVATE"))).toEqual({ error: null });
    expect(inviteFindMany.mock.calls[0][0].where).toEqual({
      circleId: { in: [CIRCLE, "csub0000000001"] },
      status: "PENDING",
    });
    expect(inviteDeleteMany).toHaveBeenCalledWith({
      where: { id: { in: ["cinvite0000001", "cinvite0000002"] }, status: "PENDING" },
    });
    expect(notificationDeleteMany).toHaveBeenCalledWith({
      where: {
        type: "CIRCLE_INVITE",
        OR: [
          { circleId: CIRCLE, recipientId: INVITEE },
          { circleId: "csub0000000001", recipientId: ME },
        ],
      },
    });
    expect(joinRequestDeleteMany).not.toHaveBeenCalled();
  });

  it("going PRIVATE commits the privacy change and the invite withdrawal together, under the lock, before the embedding call", async () => {
    membership = { role: "OWNER" };
    user = { ...user, id: "cowner00000001" };
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC", slug: "runners", parentId: null };
    circleFindMany.mockResolvedValue([{ id: "csub0000000002", slug: "b" }, { id: "csub0000000001", slug: "a" }]);
    inviteFindMany.mockResolvedValue([{ id: "cinvite0000001", circleId: CIRCLE, inviteeId: INVITEE }]);
    expect(await updateCircleDetails(CIRCLE, detailsForm("PRIVATE"))).toEqual({ error: null });
    const commit = events.indexOf("commit");
    expect(events.slice(0, commit + 1)).toEqual([
      "begin",
      `lock:circle-access:${CIRCLE}`,
      "circle.update:tx",
      "circle.findMany:tx",
      // Sub-circles locked after their parent, in a fixed order.
      "lock:circle-access:csub0000000001",
      "lock:circle-access:csub0000000002",
      "circle.updateMany:tx",
      "invite.deleteMany:tx",
      "notification.deleteMany:tx",
      "commit",
    ]);
    // The slow external call only once that has committed.
    expect(events.indexOf("embedding")).toBeGreaterThan(commit);
    expect(events).not.toContain("embedding:tx");
  });

  it("judges the privacy change on the Circle as it is under the lock, not as first read", async () => {
    membership = { role: "OWNER" };
    user = { ...user, id: "cowner00000001" };
    // Read PUBLIC, but another edit made it PRIVATE (and withdrew its invites) before this one got the lock.
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PUBLIC", slug: "runners", parentId: null };
    circleReread = () => ({ visibility: "PRIVATE" });
    expect(await updateCircleDetails(CIRCLE, detailsForm("PRIVATE"))).toEqual({ error: null });
    // No change of privacy any more, so nothing is withdrawn: invites sent since it went private stand.
    expect(inviteFindMany).not.toHaveBeenCalled();
    expect(inviteDeleteMany).not.toHaveBeenCalled();
  });

  it("a plain join racing a change to PRIVATE never gets in through the public path", async () => {
    // Read PUBLIC at the start; under the lock the Circle has gone PRIVATE and the invite was withdrawn.
    circleReread = () => ({ visibility: "PRIVATE" });
    inviteFindFirst.mockResolvedValue(pendingInvite);
    inviteUpdateMany.mockResolvedValue({ count: 0 });
    membership = { role: "MODERATOR" };
    expect(await joinCircle(CIRCLE)).toEqual({ error: "not_found", requested: false });
    expect(membershipCreateMany).not.toHaveBeenCalled();
    expect(notifyCircleJoined).not.toHaveBeenCalled();
    expect(notifySubscribers).not.toHaveBeenCalled();
    expect(events.filter((e) => e.startsWith("lock:"))).toEqual([
      `lock:circle-access:${CIRCLE}`,
      `lock:circle-access:${CIRCLE}`,
    ]);
  });

  it("accepting an invite claims it and adds the member in one transaction under the lock", async () => {
    membership = { role: "MODERATOR" };
    inviteFindFirst.mockResolvedValue(pendingInvite);
    // It went PRIVATE after being read, but the invite still stood when claimed: they are in, and a PRIVATE Circle's
    // membership is not announced to subscribers.
    circleReread = () => ({ visibility: "PRIVATE" });
    expect((await joinCircle(CIRCLE)).error).toBeNull();
    expect(events.slice(0, events.indexOf("commit") + 1)).toEqual([
      "begin",
      `lock:circle-access:${CIRCLE}`,
      "invite.updateMany:tx",
      "membership.createMany:tx",
      "commit",
    ]);
    expect(notifyCircleJoined).toHaveBeenCalledTimes(1);
    expect(notifySubscribers).not.toHaveBeenCalled();
  });

  it("sends invites and their bell rows under the lock, pushing only after", async () => {
    const fd = new FormData();
    fd.append("inviteeIds", INVITEE);
    membership = { role: "MODERATOR" };
    pushActivityNotification.mockImplementation(async () => {
      events.push("push");
    });
    expect((await inviteToCircle(CIRCLE, fd)).error).toBeNull();
    expect(events).toEqual([
      "begin",
      `lock:circle-access:${CIRCLE}`,
      "invite.createManyAndReturn:tx",
      "notification.createMany:tx",
      "commit",
      "push",
    ]);
  });

  it("going PUBLIC keeps pending invites and clears pending join requests", async () => {
    membership = { role: "OWNER" };
    user = { ...user, id: "cowner00000001" };
    circle = { id: CIRCLE, createdById: "cowner00000001", visibility: "PRIVATE", slug: "runners", parentId: null };
    expect(await updateCircleDetails(CIRCLE, detailsForm("PUBLIC"))).toEqual({ error: null });
    expect(joinRequestDeleteMany).toHaveBeenCalledWith({ where: { circleId: CIRCLE, status: "PENDING" } });
    expect(inviteDeleteMany).not.toHaveBeenCalled();
    expect(inviteFindMany).not.toHaveBeenCalled();
  });
});
