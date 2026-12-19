import { beforeEach, describe, expect, it, vi } from "vitest";

// requestConnection used to upsert the (requester, target) row with `status: "PENDING"` whatever it held, so asking
// someone you were already connected with reset an ACCEPTED connection to PENDING (and a reverse request made a second
// row). Every state of the pair is checked here against an in-memory database whose operations yield between steps,
// so concurrent calls really interleave.

const A = "cusera00000001";
const B = "cuserb00000001";

type Status = "PENDING" | "ACCEPTED" | "DECLINED";
type Row = { id: string; requesterId: string; targetId: string; intentTag: string; status: Status; respondedAt: Date | null };
type UserRow = { id: string; name: string; status: string; isAdmin: boolean; isGuestPreview: boolean; openToIntents: string[] };

let me = A;
let rows: Row[] = [];
let users: UserRow[] = [];
let notifications: Array<{ recipientId: string; actorId: string; type: string; connectionId: string }> = [];
let blocked = false;
let rateLimitAllows = true;
let beforeUpdateMany: (() => void) | null = null;
let nextId = 1;

const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};

type PairWhere = { id?: string; requesterId_targetId?: { requesterId: string; targetId: string } };
function findRow(where: PairWhere): Row | undefined {
  if (where.id) return rows.find((r) => r.id === where.id);
  const pair = where.requesterId_targetId!;
  return rows.find((r) => r.requesterId === pair.requesterId && r.targetId === pair.targetId);
}

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth-guards", () => ({
  requireUser: async () => ({ id: me, name: `N ${me}`, isAppReviewDemo: false }),
  requireVerifiedUser: async () => ({ id: me, name: `N ${me}`, isAppReviewDemo: false }),
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => rateLimitAllows }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => blocked }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
vi.mock("@/lib/notify-push", () => ({ pushActivityNotification: vi.fn() }));
vi.mock("@/lib/realtime-server", () => ({ notifyBadgeChange: vi.fn() }));
vi.mock("@/lib/hidden-chats", () => ({ getHiddenPeerIds: async () => [] }));
vi.mock("@/lib/latest-messages", () => ({ latestMessageAtByConversation: async () => new Map() }));
vi.mock("@/lib/app-review-demo", () => ({ isDemoContactRefused: () => false }));
vi.mock("@/lib/direct-conversation", () => ({
  findDirectConversationId: async () => null,
  findDirectConversationIds: async () => new Map(),
  startDirectConversation: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        await tick();
        return users.find((u) => u.id === where.id) ?? null;
      },
    },
    connection: {
      findUnique: async ({ where }: { where: PairWhere }) => {
        await tick();
        const row = findRow(where);
        return row ? { ...row } : null;
      },
      create: async ({ data }: { data: { requesterId: string; targetId: string; intentTag: string } }) => {
        await tick();
        if (findRow({ requesterId_targetId: data })) {
          const { Prisma } = await import("@/generated/prisma/client");
          throw new Prisma.PrismaClientKnownRequestError("dup", { code: "P2002", clientVersion: "7" });
        }
        const row: Row = { id: `conn-${nextId++}`, ...data, status: "PENDING", respondedAt: null };
        rows.push(row);
        return { ...row };
      },
      updateMany: async ({ where, data }: { where: { id: string; status: Status }; data: Partial<Row> }) => {
        beforeUpdateMany?.();
        await tick();
        const row = rows.find((r) => r.id === where.id && r.status === where.status);
        if (!row) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
        await tick();
        const row = rows.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return { ...row };
      },
      // Real upsert semantics, so the old unconditional upsert would fail these tests on behaviour, not on a stub.
      upsert: async ({ where, create, update }: { where: PairWhere; create: Omit<Row, "id" | "status" | "respondedAt">; update: Partial<Row> }) => {
        await tick();
        const row = findRow(where);
        if (row) {
          Object.assign(row, update);
          return { ...row };
        }
        const created: Row = { id: `conn-${nextId++}`, ...create, status: "PENDING", respondedAt: null };
        rows.push(created);
        return { ...created };
      },
    },
    notification: {
      create: async ({ data }: { data: (typeof notifications)[number] }) => {
        await tick();
        notifications.push(data);
        return data;
      },
    },
    conversation: { create: async () => ({ id: "conv-1" }) },
    subscription: { createMany: async () => ({ count: 2 }) },
  },
}));

const { requestConnection, respondToConnection } = await import("./connections");

function form(targetId: string, intentTag = "FRIENDSHIP") {
  const fd = new FormData();
  fd.set("targetId", targetId);
  fd.set("intentTag", intentTag);
  return fd;
}
function as<T>(userId: string, run: () => Promise<T>): Promise<T> {
  me = userId;
  return run();
}
const requestsSent = () => notifications.filter((n) => n.type === "CONNECTION_REQUEST");
const seed = (row: Omit<Row, "id" | "respondedAt"> & { respondedAt?: Date | null }) => {
  const full: Row = { id: `conn-${nextId++}`, respondedAt: null, ...row };
  rows.push(full);
  return full;
};

beforeEach(() => {
  me = A;
  rows = [];
  notifications = [];
  blocked = false;
  rateLimitAllows = true;
  beforeUpdateMany = null;
  nextId = 1;
  const user = (id: string): UserRow => ({
    id,
    name: `N ${id}`,
    status: "ACTIVE",
    isAdmin: false,
    isGuestPreview: false,
    openToIntents: ["FRIENDSHIP", "PROFESSIONAL"],
  });
  users = [user(A), user(B)];
});

describe("requestConnection: an existing connection is never reset", () => {
  it("A asking B again after B accepted keeps it ACCEPTED, sends nothing and answers already_connected", async () => {
    const row = seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "ACCEPTED", respondedAt: new Date() });

    expect(await as(A, () => requestConnection(form(B, "PROFESSIONAL")))).toEqual({ error: "already_connected" });

    expect(rows).toEqual([row]);
    expect(rows[0]).toMatchObject({ status: "ACCEPTED", intentTag: "FRIENDSHIP" });
    expect(notifications).toEqual([]);
  });

  it("B asking A after accepting A's request keeps the one ACCEPTED row and creates no second one", async () => {
    seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "ACCEPTED", respondedAt: new Date() });

    expect(await as(B, () => requestConnection(form(A)))).toEqual({ error: "already_connected" });

    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACCEPTED");
    expect(notifications).toEqual([]);
  });

  it("the real flow: request, accept, then request again from either side stays ACCEPTED", async () => {
    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: null });
    const id = rows[0].id;
    expect(await as(B, () => respondToConnection(id, true))).toMatchObject({ error: null });

    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "already_connected" });
    expect(await as(B, () => requestConnection(form(A)))).toEqual({ error: "already_connected" });

    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACCEPTED");
    expect(requestsSent()).toHaveLength(1);
  });
});

describe("requestConnection: other states", () => {
  it("a fresh request creates a PENDING row and notifies once", async () => {
    expect(await as(A, () => requestConnection(form(B, "PROFESSIONAL")))).toEqual({ error: null });

    expect(rows).toEqual([expect.objectContaining({ requesterId: A, targetId: B, intentTag: "PROFESSIONAL", status: "PENDING" })]);
    expect(requestsSent()).toEqual([{ recipientId: B, actorId: A, type: "CONNECTION_REQUEST", connectionId: rows[0].id }]);
  });

  it("repeating a still-pending request is a quiet no-op (no second notification, row untouched)", async () => {
    await as(A, () => requestConnection(form(B, "FRIENDSHIP")));

    expect(await as(A, () => requestConnection(form(B, "PROFESSIONAL")))).toEqual({ error: null });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "PENDING", intentTag: "FRIENDSHIP" });
    expect(requestsSent()).toHaveLength(1);
  });

  it("a double submit of a fresh request writes one row and one notification", async () => {
    const results = await Promise.all([
      as(A, () => requestConnection(form(B))),
      as(A, () => requestConnection(form(B))),
    ]);

    expect(results).toEqual([{ error: null }, { error: null }]);
    expect(rows).toHaveLength(1);
    expect(requestsSent()).toHaveLength(1);
  });

  it("their pending request to me answers pending_from_them and writes nothing (unchanged)", async () => {
    seed({ requesterId: B, targetId: A, intentTag: "FRIENDSHIP", status: "PENDING" });

    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "pending_from_them" });

    expect(rows).toHaveLength(1);
    expect(notifications).toEqual([]);
  });

  it("my declined request re-opens as PENDING with the new intent and notifies (unchanged)", async () => {
    const respondedAt = new Date("2026-12-01T00:00:00Z");
    seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "DECLINED", respondedAt });

    expect(await as(A, () => requestConnection(form(B, "PROFESSIONAL")))).toEqual({ error: null });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "PENDING", intentTag: "PROFESSIONAL", respondedAt });
    expect(requestsSent()).toEqual([expect.objectContaining({ recipientId: B, connectionId: rows[0].id })]);
  });

  it("a request I declined from them doesn't stop me asking them (new forward row, unchanged)", async () => {
    seed({ requesterId: B, targetId: A, intentTag: "FRIENDSHIP", status: "DECLINED" });

    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: null });

    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ requesterId: A, targetId: B, status: "PENDING" });
    expect(requestsSent()).toHaveLength(1);
  });

  it("self, blocked, inactive, admin, closed intent and rate limit answer as before and write nothing", async () => {
    expect(await as(A, () => requestConnection(form(A)))).toEqual({ error: "invalid" });

    blocked = true;
    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "not_found" });
    blocked = false;

    users[1].status = "DEACTIVATED";
    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "not_found" });
    users[1].status = "ACTIVE";

    users[1].isAdmin = true;
    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "not_found" });
    users[1].isAdmin = false;

    users[1].openToIntents = ["PROFESSIONAL"];
    expect(await as(A, () => requestConnection(form(B, "FRIENDSHIP")))).toEqual({ error: "intent_not_open" });

    rateLimitAllows = false;
    expect(await as(A, () => requestConnection(form(B, "PROFESSIONAL")))).toEqual({ error: "rate_limited" });

    expect(rows).toEqual([]);
    expect(notifications).toEqual([]);
  });

  it("blocked still answers not_found when the two are connected (the block check comes first)", async () => {
    seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "ACCEPTED" });
    blocked = true;

    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "not_found" });
    expect(rows[0].status).toBe("ACCEPTED");
  });
});

describe("requestConnection: races", () => {
  it.each([
    ["accept listed first", true],
    ["re-request listed first", false],
  ])("a re-request racing B's accept never leaves the row PENDING (%s)", async (_label, acceptFirst) => {
    const row = seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "PENDING" });
    const accept = () => as(B, () => respondToConnection(row.id, true));
    const again = () => as(A, () => requestConnection(form(B)));

    await Promise.all(acceptFirst ? [accept(), again()] : [again(), accept()]);

    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("ACCEPTED");
    expect(requestsSent()).toEqual([]);
    expect(notifications.filter((n) => n.type === "CONNECTION_ACCEPTED")).toHaveLength(1);
  });

  it("a declined row that becomes ACCEPTED between the read and the write is not reset to PENDING", async () => {
    const row = seed({ requesterId: A, targetId: B, intentTag: "FRIENDSHIP", status: "DECLINED" });
    beforeUpdateMany = () => {
      row.status = "ACCEPTED";
    };

    expect(await as(A, () => requestConnection(form(B)))).toEqual({ error: "already_connected" });

    expect(rows[0].status).toBe("ACCEPTED");
    expect(notifications).toEqual([]);
  });
});
