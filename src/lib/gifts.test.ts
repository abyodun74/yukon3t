import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GIFT_MESSAGE_MAX,
  LIVE_GIFT_QUEUE_MAX,
  canEquip,
  createGiftEffectQueue,
  expandProductItems,
  giftMessageRefusal,
  giftSendRefusal,
  giftVisibleOnProfile,
  giftsEnabledFor,
  giftsFromAllows,
  giftsHref,
  isAwardProduct,
  isFreeGiftProduct,
  liveEffectFor,
  normalizeGiftMessage,
  systemAwardRefusal,
  type GiftParty,
  type GiftsFromValue,
} from "@/lib/gifts";

const NOW = new Date("2026-11-12T12:00:00Z");
const adultBirth = new Date("1990-05-01T00:00:00Z");
const minorBirth = new Date("2010-05-01T00:00:00Z"); // 16
const justEighteen = new Date("2008-11-12T00:00:00Z");

function party(over: Partial<GiftParty> = {}): GiftParty {
  return { id: "u1", status: "ACTIVE", isAdmin: true, isGuestPreview: false, birthDate: adultBirth, ...over };
}
function recipient(over: Partial<GiftParty> & { giftsFrom?: GiftsFromValue } = {}) {
  return { ...party({ id: "u2" }), giftsFrom: "CONNECTIONS" as GiftsFromValue, ...over };
}
const base = {
  sender: party(),
  recipient: recipient(),
  connected: true,
  blocked: false,
  context: "DIRECT" as const,
  now: NOW,
};

describe("giftsEnabledFor (the one feature gate)", () => {
  it("is on for site admins only in Phase 1", () => {
    expect(giftsEnabledFor({ isAdmin: true })).toBe(true);
    expect(giftsEnabledFor({ isAdmin: false })).toBe(false);
  });
  it("is never on for the guest identity, or nobody", () => {
    expect(giftsEnabledFor({ isAdmin: true, isGuestPreview: true })).toBe(false);
    expect(giftsEnabledFor(null)).toBe(false);
    expect(giftsEnabledFor(undefined)).toBe(false);
  });
});

describe("the GIFTS_OPEN switch (giftsEnabledFor in both modes)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const member = { isAdmin: false, isGuestPreview: false };
  const admin = { isAdmin: true, isGuestPreview: false };

  it("unset, empty, admin or an unknown value: admins only, exactly as before; never the guest", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const value of [undefined, "", "admin", "ADMIN", "everyone", "true", "1", "off"]) {
      vi.unstubAllEnvs();
      if (value === undefined) vi.stubEnv("GIFTS_OPEN", undefined);
      else vi.stubEnv("GIFTS_OPEN", value);
      expect(giftsEnabledFor(admin), `${value}: admin`).toBe(true);
      expect(giftsEnabledFor(member), `${value}: member`).toBe(false);
      expect(giftsEnabledFor({ isAdmin: false }), `${value}: member, no guest flag`).toBe(false);
      expect(giftsEnabledFor({ isAdmin: true, isGuestPreview: true }), `${value}: guest admin`).toBe(false);
      expect(giftsEnabledFor({ isAdmin: false, isGuestPreview: true }), `${value}: guest`).toBe(false);
      expect(giftsEnabledFor(null), `${value}: nobody`).toBe(false);
    }
    error.mockRestore();
  });

  it("all: every member, admins still; never the guest identity or nobody", () => {
    vi.stubEnv("GIFTS_OPEN", "all");
    expect(giftsEnabledFor(member)).toBe(true);
    expect(giftsEnabledFor({ isAdmin: false })).toBe(true);
    expect(giftsEnabledFor(admin)).toBe(true);
    expect(giftsEnabledFor({ isAdmin: false, isGuestPreview: true })).toBe(false);
    expect(giftsEnabledFor({ isAdmin: true, isGuestPreview: true })).toBe(false);
    expect(giftsEnabledFor(null)).toBe(false);
    expect(giftsEnabledFor(undefined)).toBe(false);
  });

  it("admin mode: an ordinary sender is refused and an ordinary recipient is unavailable, as before", () => {
    vi.stubEnv("GIFTS_OPEN", "admin");
    const sender = party({ isAdmin: false });
    const to = recipient({ isAdmin: false });
    expect(giftSendRefusal({ ...base, sender, recipient: to })).toBe("disabled");
    expect(giftSendRefusal({ ...base, recipient: to })).toBe("unavailable");
    expect(systemAwardRefusal(to)).toBe("unavailable");
  });

  describe("all mode: two ordinary members, every per-send rule still applies", () => {
    beforeEach(() => {
      vi.stubEnv("GIFTS_OPEN", "all");
    });
    const sender = party({ isAdmin: false });
    const to = (over: Partial<GiftParty> & { giftsFrom?: GiftsFromValue } = {}) => recipient({ isAdmin: false, ...over });
    const open = { ...base, sender, recipient: to() };

    it("an adult member can send to an adult connection", () => {
      expect(giftSendRefusal(open)).toBeNull();
      expect(systemAwardRefusal(to())).toBeNull();
    });
    it("the guest identity never sends or receives", () => {
      expect(giftSendRefusal({ ...open, sender: party({ isAdmin: false, isGuestPreview: true }) })).toBe("disabled");
      expect(giftSendRefusal({ ...open, recipient: to({ isGuestPreview: true }) })).toBe("unavailable");
      expect(systemAwardRefusal(to({ isGuestPreview: true }))).toBe("unavailable");
    });
    it("a suspended or banned recipient is unavailable (also at delivery and for awards)", () => {
      for (const status of ["SUSPENDED", "BANNED", "DELETED"]) {
        expect(giftSendRefusal({ ...open, recipient: to({ status }) }), status).toBe("unavailable");
        expect(giftSendRefusal({ ...open, recipient: to({ status }), atDelivery: true }), status).toBe("unavailable");
        expect(systemAwardRefusal(to({ status })), status).toBe("unavailable");
      }
    });
    it("a block either way is refused", () => {
      expect(giftSendRefusal({ ...open, blocked: true })).toBe("unavailable");
      expect(giftSendRefusal({ ...open, blocked: true, atDelivery: true })).toBe("unavailable");
    });
    it("only a known adult sends", () => {
      expect(giftSendRefusal({ ...open, sender: party({ isAdmin: false, birthDate: null }) })).toBe("adult_only");
      expect(giftSendRefusal({ ...open, sender: party({ isAdmin: false, birthDate: minorBirth }) })).toBe("adult_only");
    });
    it("an under-18 receives only from a connection and never in a live stream, whatever giftsFrom says", () => {
      const minor = to({ birthDate: minorBirth, giftsFrom: "EVERYONE" });
      expect(giftSendRefusal({ ...open, recipient: minor, connected: false })).toBe("not_accepting");
      expect(giftSendRefusal({ ...open, recipient: minor, connected: true, context: "LIVE" })).toBe("not_accepting");
      expect(giftSendRefusal({ ...open, recipient: to({ birthDate: null, giftsFrom: "EVERYONE" }), connected: false })).toBe("not_accepting");
      expect(giftSendRefusal({ ...open, recipient: minor, connected: true })).toBeNull();
    });
    it("the recipient's giftsFrom decides (default CONNECTIONS keeps strangers out)", () => {
      expect(giftSendRefusal({ ...open, recipient: to({ giftsFrom: "NOBODY" }) })).toBe("not_accepting");
      expect(giftSendRefusal({ ...open, connected: false })).toBe("not_accepting");
      expect(giftSendRefusal({ ...open, connected: false, recipient: to({ giftsFrom: "EVERYONE" }) })).toBeNull();
    });
    it("a gift to yourself is still refused", () => {
      expect(giftSendRefusal({ ...open, recipient: to({ id: sender.id }) })).toBe("self");
    });
  });
});

describe("giftsFromAllows", () => {
  it("follows the recipient's choice", () => {
    expect(giftsFromAllows("EVERYONE", false)).toBe(true);
    expect(giftsFromAllows("CONNECTIONS", true)).toBe(true);
    expect(giftsFromAllows("CONNECTIONS", false)).toBe(false);
    expect(giftsFromAllows("NOBODY", true)).toBe(false);
  });
});

describe("gift note", () => {
  it("trims, and treats empty as no note", () => {
    expect(normalizeGiftMessage("  hi  ")).toBe("hi");
    expect(normalizeGiftMessage("   ")).toBeNull();
    expect(normalizeGiftMessage(null)).toBeNull();
    expect(normalizeGiftMessage(42)).toBeNull();
  });
  it("allows up to GIFT_MESSAGE_MAX characters, counted as people see them", () => {
    expect(giftMessageRefusal(null)).toBeNull();
    expect(giftMessageRefusal("a".repeat(GIFT_MESSAGE_MAX))).toBeNull();
    expect(giftMessageRefusal("a".repeat(GIFT_MESSAGE_MAX + 1))).toBe("too_long");
    // 140 emoji are 280 UTF-16 units but 140 characters.
    expect(giftMessageRefusal("🎁".repeat(GIFT_MESSAGE_MAX))).toBeNull();
  });
});

describe("giftSendRefusal", () => {
  it("allows an adult to send to an adult connection", () => {
    expect(giftSendRefusal(base)).toBeNull();
  });

  it("refuses when gifts aren't on for the sender, but not at delivery", () => {
    const sender = party({ isAdmin: false });
    expect(giftSendRefusal({ ...base, sender })).toBe("disabled");
    expect(giftSendRefusal({ ...base, sender, atDelivery: true })).toBeNull();
  });

  it("refuses a gift to yourself", () => {
    expect(giftSendRefusal({ ...base, recipient: recipient({ id: "u1" }) })).toBe("self");
  });

  it("refuses a recipient gifts aren't on for, or who isn't active, as plain unavailable (also at delivery)", () => {
    expect(giftSendRefusal({ ...base, recipient: recipient({ isAdmin: false }) })).toBe("unavailable");
    expect(giftSendRefusal({ ...base, recipient: recipient({ status: "SUSPENDED" }) })).toBe("unavailable");
    expect(giftSendRefusal({ ...base, recipient: recipient({ isAdmin: false }), atDelivery: true })).toBe("unavailable");
  });

  it("refuses across a block either way with the same answer as any unavailable recipient", () => {
    expect(giftSendRefusal({ ...base, blocked: true })).toBe("unavailable");
    expect(giftSendRefusal({ ...base, blocked: true, atDelivery: true })).toBe("unavailable");
  });

  it("only lets a known adult send", () => {
    expect(giftSendRefusal({ ...base, sender: party({ birthDate: null }) })).toBe("adult_only");
    expect(giftSendRefusal({ ...base, sender: party({ birthDate: minorBirth }) })).toBe("adult_only");
    expect(giftSendRefusal({ ...base, sender: party({ birthDate: justEighteen }) })).toBeNull();
  });

  it("lets an under-18 receive only from a connection, never in a live stream, whatever giftsFrom says", () => {
    const minor = recipient({ birthDate: minorBirth, giftsFrom: "EVERYONE" });
    expect(giftSendRefusal({ ...base, recipient: minor, connected: true })).toBeNull();
    expect(giftSendRefusal({ ...base, recipient: minor, connected: false })).toBe("not_accepting");
    expect(giftSendRefusal({ ...base, recipient: minor, connected: true, context: "LIVE" })).toBe("not_accepting");
    // An unknown birth date counts as under 18.
    const unknown = recipient({ birthDate: null, giftsFrom: "EVERYONE" });
    expect(giftSendRefusal({ ...base, recipient: unknown, connected: false })).toBe("not_accepting");
  });

  it("follows the recipient's giftsFrom", () => {
    expect(giftSendRefusal({ ...base, recipient: recipient({ giftsFrom: "NOBODY" }) })).toBe("not_accepting");
    expect(giftSendRefusal({ ...base, connected: false })).toBe("not_accepting");
    expect(giftSendRefusal({ ...base, connected: false, recipient: recipient({ giftsFrom: "EVERYONE" }) })).toBeNull();
    expect(
      giftSendRefusal({ ...base, connected: false, recipient: recipient({ giftsFrom: "EVERYONE" }), context: "LIVE" }),
    ).toBeNull();
  });
});

describe("expandProductItems", () => {
  it("gives one entry per item per copy (a box gives everything inside it)", () => {
    expect(expandProductItems([{ itemId: "wave", quantity: 1 }])).toEqual(["wave"]);
    expect(
      expandProductItems([
        { itemId: "heart", quantity: 1 },
        { itemId: "rose", quantity: 2 },
      ]),
    ).toEqual(["heart", "rose", "rose"]);
  });
  it("never gives less than one or more than ten of one item", () => {
    expect(expandProductItems([{ itemId: "x", quantity: 0 }])).toEqual(["x"]);
    expect(expandProductItems([{ itemId: "x", quantity: 500 }])).toHaveLength(10);
  });
});

describe("canEquip", () => {
  it("needs a frame or badge with an unrevoked copy", () => {
    expect(canEquip({ kind: "FRAME" }, [{ revokedAt: null }])).toBe(true);
    expect(canEquip({ kind: "BADGE" }, [{ revokedAt: new Date() }, { revokedAt: null }])).toBe(true);
    expect(canEquip({ kind: "BADGE" }, [{ revokedAt: new Date() }])).toBe(false);
    expect(canEquip({ kind: "FRAME" }, [])).toBe(false);
    expect(canEquip({ kind: "STICKER" }, [{ revokedAt: null }])).toBe(false);
    expect(canEquip(null, [{ revokedAt: null }])).toBe(false);
  });
});

describe("liveEffectFor / giftsHref / giftVisibleOnProfile", () => {
  it("plays a product's live effect, or the sparkle", () => {
    expect(liveEffectFor([{ kind: "FRAME", assetKey: "gold" }, { kind: "LIVE_EFFECT", assetKey: "confetti" }])).toBe("confetti");
    expect(liveEffectFor([{ kind: "STICKER", assetKey: "wave" }])).toBe("sparkle");
  });
  it("links a gift notification to the recipient's Gifts area", () => {
    expect(giftsHref("me")).toBe("/u/me#gifts");
  });
  it("shows the recipient delivered and opened gifts, visitors only opened ones, and nobody across a block", () => {
    expect(giftVisibleOnProfile({ status: "DELIVERED", viewerIsRecipient: true, blocked: false })).toBe(true);
    expect(giftVisibleOnProfile({ status: "OPENED", viewerIsRecipient: true, blocked: false })).toBe(true);
    expect(giftVisibleOnProfile({ status: "HIDDEN_BY_RECIPIENT", viewerIsRecipient: true, blocked: false })).toBe(false);
    expect(giftVisibleOnProfile({ status: "DELIVERED", viewerIsRecipient: false, blocked: false })).toBe(false);
    expect(giftVisibleOnProfile({ status: "OPENED", viewerIsRecipient: false, blocked: false })).toBe(true);
    expect(giftVisibleOnProfile({ status: "OPENED", viewerIsRecipient: false, blocked: true })).toBe(false);
    expect(giftVisibleOnProfile({ status: "REVOKED", viewerIsRecipient: false, blocked: false })).toBe(false);
  });
});

describe("createGiftEffectQueue (one live stream's gift effects)", () => {
  it("plays one effect at a time, in order, each id once", () => {
    const play = vi.fn();
    const queue = createGiftEffectQueue(play);
    queue.push([
      { id: "a", effect: "confetti" },
      { id: "b", effect: "sparkle" },
    ]);
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenLastCalledWith({ id: "a", effect: "confetti" });
    // A refetch returning the same ids again adds nothing.
    queue.push([
      { id: "a", effect: "confetti" },
      { id: "b", effect: "sparkle" },
    ]);
    expect(queue.size).toBe(1);
    queue.done();
    expect(play).toHaveBeenLastCalledWith({ id: "b", effect: "sparkle" });
    queue.done();
    expect(queue.playing).toBe(false);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it("keeps at most LIVE_GIFT_QUEUE_MAX waiting and drops the rest of a burst", () => {
    const play = vi.fn();
    const queue = createGiftEffectQueue(play);
    queue.push(Array.from({ length: 20 }, (_, i) => ({ id: `g${i}`, effect: "sparkle" })));
    expect(play).toHaveBeenCalledTimes(1);
    // The first of the burst is playing; the next ones wait, up to the cap.
    expect(queue.size).toBe(LIVE_GIFT_QUEUE_MAX - 1);
    let played = 1;
    while (queue.playing) {
      queue.done();
      if (queue.playing) played++;
    }
    expect(played).toBe(LIVE_GIFT_QUEUE_MAX);
  });

  it("starts again after going idle, and clear empties it", () => {
    const play = vi.fn();
    const queue = createGiftEffectQueue(play);
    queue.push([{ id: "a", effect: "x" }]);
    queue.done();
    queue.push([{ id: "b", effect: "x" }]);
    expect(play).toHaveBeenCalledTimes(2);
    queue.push([{ id: "c", effect: "x" }]);
    queue.clear();
    expect(queue.size).toBe(0);
    expect(queue.playing).toBe(false);
  });
});

// Gift Universe Phase B: challenge winner moments share the live room's one effect queue with gift effects.
describe("createGiftEffectQueue with challenge winner moments", () => {
  it("plays gifts and winner moments one at a time, in arrival order, each once", () => {
    const played: string[] = [];
    const queue = createGiftEffectQueue<{ id: string; effect: string; title?: string }>((e) => played.push(e.id));
    queue.push([{ id: "gift-1", effect: "confetti" }]);
    queue.push([{ id: "ch1:1700000000000", effect: "challenge-winner", title: "Cup" }]);
    queue.push([{ id: "gift-1", effect: "confetti" }]); // a refetch returning it again
    expect(played).toEqual(["gift-1"]);
    expect(queue.playing).toBe(true);
    queue.done();
    expect(played).toEqual(["gift-1", "ch1:1700000000000"]);
    queue.done();
    expect(queue.playing).toBe(false);
    // A later refetch of the same moment never replays it.
    queue.push([{ id: "ch1:1700000000000", effect: "challenge-winner" }]);
    expect(played).toHaveLength(2);
  });

  it("drops a burst beyond the queue's cap, whichever kind it is", () => {
    const played: string[] = [];
    const queue = createGiftEffectQueue((e) => played.push(e.id));
    const burst = Array.from({ length: LIVE_GIFT_QUEUE_MAX + 3 }, (_, i) => ({ id: `m${i}`, effect: i % 2 ? "challenge-winner" : "sparkle" }));
    queue.push(burst);
    expect(queue.size).toBe(LIVE_GIFT_QUEUE_MAX - 1);
  });
});

describe("system awards (Phase B)", () => {
  const recipient = (over: Record<string, unknown> = {}) => ({ status: "ACTIVE", isAdmin: true, isGuestPreview: false, ...over });
  it("only needs the recipient to be ACTIVE, not the guest identity, with gifts on (no sender rules apply)", () => {
    expect(systemAwardRefusal(recipient())).toBeNull();
    expect(systemAwardRefusal(recipient({ status: "SUSPENDED" }))).toBe("unavailable");
    expect(systemAwardRefusal(recipient({ status: "BANNED" }))).toBe("unavailable");
    expect(systemAwardRefusal(recipient({ isGuestPreview: true }))).toBe("unavailable");
    expect(systemAwardRefusal(recipient({ isAdmin: false }))).toBe("unavailable");
  });
  it("tells an award from a free kind word", () => {
    const award = { sku: "award.arena-champion", webPriceMinor: 0, occasionTags: ["tournament_win"] };
    expect(isAwardProduct(award)).toBe(true);
    expect(isFreeGiftProduct(award)).toBe(false);
    expect(isAwardProduct({ ...award, webPriceMinor: 99 })).toBe(false);
    expect(isAwardProduct({ ...award, sku: "free.thank-you", occasionTags: ["appreciation"] })).toBe(false);
    expect(isAwardProduct({ ...award, occasionTags: ["appreciation"] })).toBe(false);
  });
});
