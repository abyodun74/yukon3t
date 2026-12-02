import { beforeEach, describe, expect, it, vi } from "vitest";

// startLostInTranslation / getLostInTranslationGame / submitLostInTranslationAnswer / endLostInTranslationGame
// (actions/lost-in-translation.ts) against a mocked database: 1:1 chats between eligible connections only, the card
// sent through the ordinary non-E2EE message path, one open game per pair, each player only their own facet, both
// answer limiters before any check, and a guarded advance so two right answers at once move the game on once.

const A = "cuseraaaaaaaaa1";
const B = "cuserbbbbbbbbb1";
const CHAT = "cchat000000001";
const PAIR = "cpair000000001";
const GAME = "cgame000000001";
const MESSAGE = "cmessage000001";

type Game = {
  id: string;
  status: "OPEN" | "COMPLETED" | "ENDED";
  level: number;
  round: number;
  conceptKeys: string[];
  pair: { id: string; userAId: string; userBId: string; level: number };
  message: { conversationId: string; conversation: { isGroup: boolean; members: { userId: string; e2eeEnabledAt: Date | null }[] } };
};

let me: string;
let locked: boolean;
let membership: { hiddenAt: Date | null } | null;
let conversation: { isGroup: boolean; members: { userId: string; e2eeEnabledAt: Date | null }[] } | null;
let connected: boolean;
let blocked: boolean;
let otherAccount: { status: string; isGuestPreview: boolean; emailVerified: Date | null; phoneVerifiedAt: Date | null } | null;
let pair: { id: string; level: number; finishedConceptKeys: string[] } | null;
let openGame: { id: string } | null;
let game: Game | null;
let advanceCount: number;

const rateLimit = vi.fn<(name: string, id: string) => Promise<boolean>>();
const createNonE2eeMessage = vi.fn();
const afterMessageSent = vi.fn();
const publishEvent = vi.fn();
const gameUpdateMany = vi.fn();
const pairUpdate = vi.fn();
const requireVerifiedUser = vi.fn();

function freshGame(overrides: Partial<Game> = {}): Game {
  return {
    id: GAME,
    status: "OPEN",
    level: 1,
    round: 1,
    conceptKeys: ["umbrella", "key", "mirror"],
    pair: { id: PAIR, userAId: A, userBId: B, level: 1 },
    message: { conversationId: CHAT, conversation: { isGroup: false, members: [{ userId: A, e2eeEnabledAt: null }, { userId: B, e2eeEnabledAt: null }] } },
    ...overrides,
  };
}

const prismaMock = {
  conversationMember: { findUnique: async () => membership },
  conversation: { findUnique: async () => conversation },
  connection: { findFirst: async () => (connected ? { id: "cconn" } : null) },
  user: { findUnique: async () => otherAccount },
  lostInTranslationPair: {
    findUnique: async () => pair,
    findUniqueOrThrow: async () => pair,
    create: async ({ data }: { data: { userAId: string; userBId: string } }) => {
      pair = { id: PAIR, level: 1, finishedConceptKeys: [] };
      expect(data).toEqual({ userAId: A, userBId: B });
      return pair;
    },
    update: async (...a: unknown[]) => pairUpdate(...a),
  },
  lostInTranslationGame: {
    findUnique: async ({ where }: { where: { id?: string; openPairId?: string } }) => (where.openPairId ? openGame : game),
    findUniqueOrThrow: async ({ where }: { where: { id?: string; messageId?: string } }) =>
      where.messageId ? { id: GAME } : game,
    updateMany: async (args: { where: { round?: number }; data: Partial<Game> }) => {
      gameUpdateMany(args);
      if (advanceCount > 0 && game) game = { ...game, ...args.data };
      return { count: advanceCount };
    },
  },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prismaMock),
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth-guards", () => ({ requireVerifiedUser: () => requireVerifiedUser() }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: (name: string, id: string) => rateLimit(name, id) }));
vi.mock("@/lib/hidden-chats", () => ({ isMembershipLocked: async () => locked }));
vi.mock("@/lib/blocks", () => ({ isBlockedEitherWay: async () => blocked }));
vi.mock("@/lib/non-e2ee-message", () => ({ createNonE2eeMessage: (...a: unknown[]) => createNonE2eeMessage(...a) }));
vi.mock("@/lib/after-message-sent", () => ({ afterMessageSent: (...a: unknown[]) => afterMessageSent(...a) }));
vi.mock("@/lib/realtime-server", () => ({ publishEvent: (...a: unknown[]) => publishEvent(...a) }));
vi.mock("@/lib/i18n/server", () => ({
  getLocale: async () => (me === A ? "en" : "fr"),
  getDictionary: async () => ({ lostInTranslation: { cardMessage: "Let's play!" } }),
}));

const { startLostInTranslation, getLostInTranslationGame, submitLostInTranslationAnswer, endLostInTranslationGame } =
  await import("@/app/actions/lost-in-translation");
const { LIT_TEXT } = await import("@/lib/lost-in-translation/text");

function signIn(id: string) {
  me = id;
  requireVerifiedUser.mockResolvedValue({ id, name: id === A ? "Ana" : "Bo" });
}

beforeEach(() => {
  signIn(A);
  locked = false;
  membership = { hiddenAt: null };
  conversation = { isGroup: false, members: [{ userId: A, e2eeEnabledAt: null }, { userId: B, e2eeEnabledAt: null }] };
  connected = true;
  blocked = false;
  otherAccount = { status: "ACTIVE", isGuestPreview: false, emailVerified: new Date(), phoneVerifiedAt: null };
  pair = { id: PAIR, level: 1, finishedConceptKeys: [] };
  openGame = null;
  game = freshGame();
  advanceCount = 1;
  rateLimit.mockReset().mockResolvedValue(true);
  createNonE2eeMessage.mockReset().mockResolvedValue({ error: null, id: MESSAGE });
  afterMessageSent.mockReset();
  publishEvent.mockReset();
  gameUpdateMany.mockReset();
  pairUpdate.mockReset();
});

describe("startLostInTranslation", () => {
  it("sends the card as an ordinary message with the game in the same insert, and notifies through it only", async () => {
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: null, gameId: GAME });
    expect(rateLimit).toHaveBeenCalledWith("lostInTranslationManage", A);
    const data = createNonE2eeMessage.mock.calls[0][0];
    expect(data).toMatchObject({ conversationId: CHAT, senderId: A, content: "Let's play!", mediaType: "NONE" });
    const create = data.lostInTranslationGame.create;
    expect(create).toMatchObject({ pairId: PAIR, openPairId: PAIR, level: 1 });
    expect(create.conceptKeys).toHaveLength(3);
    for (const key of create.conceptKeys) expect(["umbrella", "key", "mirror", "pillow"]).toContain(key);
    expect(afterMessageSent).toHaveBeenCalledTimes(1);
    expect(afterMessageSent.mock.calls[0][0]).toMatchObject({ conversationId: CHAT, memberIds: [A, B], secret: false });
  });

  it("refuses a group, a chat the player isn't in, a locked hidden chat, a secret chat and an ineligible pair", async () => {
    conversation = { isGroup: true, members: [] };
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "unavailable" });
    conversation = { isGroup: false, members: [{ userId: A, e2eeEnabledAt: null }, { userId: B, e2eeEnabledAt: null }] };
    membership = null;
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "unavailable" });
    membership = { hiddenAt: new Date() };
    locked = true;
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "hidden_locked" });
    locked = false;
    conversation = { isGroup: false, members: [{ userId: A, e2eeEnabledAt: new Date() }, { userId: B, e2eeEnabledAt: new Date() }] };
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "secret_chat" });
    conversation = { isGroup: false, members: [{ userId: A, e2eeEnabledAt: null }, { userId: B, e2eeEnabledAt: null }] };
    for (const setup of [
      () => (connected = false),
      () => (blocked = true),
      () => (otherAccount = { status: "SUSPENDED", isGuestPreview: false, emailVerified: new Date(), phoneVerifiedAt: null }),
      () => (otherAccount = { status: "ACTIVE", isGuestPreview: false, emailVerified: null, phoneVerifiedAt: null }),
      () => (otherAccount = { status: "ACTIVE", isGuestPreview: true, emailVerified: new Date(), phoneVerifiedAt: null }),
    ]) {
      connected = true;
      blocked = false;
      otherAccount = { status: "ACTIVE", isGuestPreview: false, emailVerified: new Date(), phoneVerifiedAt: null };
      setup();
      expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "unavailable" });
    }
    expect(createNonE2eeMessage).not.toHaveBeenCalled();
    expect(afterMessageSent).not.toHaveBeenCalled();
  });

  it("hands back the pair's open game instead of starting a second one", async () => {
    openGame = { id: "copen000000001" };
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "already_open", gameId: "copen000000001" });
    expect(createNonE2eeMessage).not.toHaveBeenCalled();
  });

  it("answers already_open when the partner's start won the unique open-game slot at the same moment", async () => {
    const { Prisma } = await import("@/generated/prisma/client");
    createNonE2eeMessage.mockImplementation(async () => {
      openGame = { id: "craced00000001" };
      throw new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "test" });
    });
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "already_open", gameId: "craced00000001" });
    expect(afterMessageSent).not.toHaveBeenCalled();
  });

  it("sends nothing more when the chat turned secret at the insert", async () => {
    createNonE2eeMessage.mockResolvedValue({ error: "secret_chat" });
    expect(await startLostInTranslation({ conversationId: CHAT })).toEqual({ error: "secret_chat" });
    expect(afterMessageSent).not.toHaveBeenCalled();
  });

  it("starts the level's pool over when the pair has found most of it, forgetting only that level", async () => {
    pair = { id: PAIR, level: 1, finishedConceptKeys: ["umbrella", "key", "jealousy"] };
    await startLostInTranslation({ conversationId: CHAT });
    expect(pairUpdate).toHaveBeenCalledWith({ where: { id: PAIR }, data: { finishedConceptKeys: ["jealousy"] } });
  });
});

describe("getLostInTranslationGame", () => {
  it("gives each player only their own facet, in their own language", async () => {
    const forA = await getLostInTranslationGame(GAME);
    expect(forA).toMatchObject({ error: null, view: { status: "OPEN", level: 1, round: 1, solved: [] } });
    expect(forA.error === null && forA.view.clues).toEqual([...LIT_TEXT.en.umbrella.a]);

    signIn(B);
    const forB = await getLostInTranslationGame(GAME);
    expect(forB.error === null && forB.view.clues).toEqual([...LIT_TEXT.fr.umbrella.b]);
    const json = JSON.stringify(forB);
    for (const clue of LIT_TEXT.fr.umbrella.a) expect(json).not.toContain(clue);
    for (const answer of LIT_TEXT.fr.umbrella.answers) expect(json).not.toContain(answer);
  });

  it("is not found for anyone outside the pair, and ends the game once the two are no longer eligible", async () => {
    signIn("cuserccccccccc1");
    expect(await getLostInTranslationGame(GAME)).toEqual({ error: "not_found" });
    signIn(A);
    blocked = true;
    expect(await getLostInTranslationGame(GAME)).toEqual({ error: "unavailable" });
    expect(gameUpdateMany).toHaveBeenCalledWith({
      where: { id: GAME, status: "OPEN" },
      data: { status: "ENDED", openPairId: null, endedAt: expect.any(Date) },
    });
  });
});

describe("submitLostInTranslationAnswer", () => {
  const submit = (answer: string, round = 1) => submitLostInTranslationAnswer({ gameId: GAME, round, answer });

  it("takes both limiters first, and answers a wrong guess without hints or writes", async () => {
    const result = await submit("banana");
    expect(result).toMatchObject({ error: null, outcome: "wrong" });
    expect(rateLimit).toHaveBeenCalledWith("lostInTranslationAttempt", `${A}:${GAME}:1`);
    expect(rateLimit).toHaveBeenCalledWith("lostInTranslationAttemptPair", PAIR);
    expect(gameUpdateMany).not.toHaveBeenCalled();
    rateLimit.mockResolvedValueOnce(false);
    expect(await submit("parapluie")).toEqual({ error: "rate_limited" });
  });

  it("accepts the answer in any language and moves the game on for both, guarded on the round", async () => {
    const result = await submit("  Le PARAPLUIE ");
    expect(result).toMatchObject({ error: null, outcome: "solved", word: "umbrella", view: { round: 2, solved: ["umbrella"] } });
    expect(gameUpdateMany).toHaveBeenCalledWith({ where: { id: GAME, status: "OPEN", round: 1 }, data: { round: 2 } });
    expect(pairUpdate).toHaveBeenCalledWith({ where: { id: PAIR }, data: { finishedConceptKeys: ["umbrella"] } });
    expect(publishEvent).toHaveBeenCalledWith("conversation:" + CHAT, "changed");
  });

  it("advances once when two right answers race: the second gets stale and writes no progress", async () => {
    advanceCount = 0;
    expect(await submit("umbrella")).toEqual({ error: "stale" });
    expect(pairUpdate).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("answers stale for a round the partner already solved, before any limiter", async () => {
    game = freshGame({ round: 2 });
    expect(await submit("umbrella", 1)).toEqual({ error: "stale" });
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("completes the game on the last round and moves the pair up a level", async () => {
    game = freshGame({ round: 3 });
    const result = await submit("mirror", 3);
    expect(result).toMatchObject({ error: null, outcome: "completed", word: "mirror" });
    expect(gameUpdateMany).toHaveBeenCalledWith({
      where: { id: GAME, status: "OPEN", round: 3 },
      data: { status: "COMPLETED", openPairId: null, endedAt: expect.any(Date) },
    });
    expect(pairUpdate).toHaveBeenCalledWith({ where: { id: PAIR }, data: { finishedConceptKeys: ["mirror"], level: 2 } });
  });
});

describe("endLostInTranslationGame", () => {
  it("ends an open game for both, guarded on it still being open", async () => {
    const result = await endLostInTranslationGame(GAME);
    expect(result).toMatchObject({ error: null, view: { status: "ENDED", clues: [] } });
    expect(gameUpdateMany).toHaveBeenCalledWith({
      where: { id: GAME, status: "OPEN" },
      data: { status: "ENDED", openPairId: null, endedAt: expect.any(Date) },
    });
  });
});
