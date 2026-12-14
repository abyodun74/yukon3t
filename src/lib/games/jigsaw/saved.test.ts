import { describe, expect, it } from "vitest";
import { DEAL_TICKET_MAX_AGE_MS, dealSeed } from "@/lib/games/deals";
import { formatPlacements, jigsawDeal } from "@/lib/games/jigsaw/rules";
import { createJigsawSaveStore, parseSavedJigsawGames, restoreJigsawGame, withJigsawGame } from "@/lib/games/jigsaw/saved";

// A Jigsaw kept on this device: only legal, unfinished games of the right level with a usable ticket come back.

const NOW = Date.now();
const deal = jigsawDeal("beginner", dealSeed("jigsaw", "b05"));
const twoRight = formatPlacements([
  { piece: 0, slot: deal.slotOfPiece[0] },
  { piece: 1, slot: deal.slotOfPiece[1] },
]);
const game = { dealId: "b05", ticket: "t".repeat(40), receivedAt: NOW - 1000, placements: twoRight };

describe("saved Jigsaw games", () => {
  it("restore a legal unfinished game with its board", () => {
    const r = restoreJigsawGame(game, "beginner", NOW)!;
    expect(r.game).toEqual(game);
    expect(r.state.placed).toBe(2);
  });

  it("drop a game of another level, a bad deal id, an old ticket, a tampered list; keep a finished one for its check", () => {
    expect(restoreJigsawGame(game, "expert", NOW)).toBeNull();
    expect(restoreJigsawGame({ ...game, dealId: "b00" }, "beginner", NOW)).toBeNull();
    expect(restoreJigsawGame({ ...game, ticket: "" }, "beginner", NOW)).toBeNull();
    expect(restoreJigsawGame({ ...game, receivedAt: NOW - DEAL_TICKET_MAX_AGE_MS }, "beginner", NOW)).toBeNull();
    expect(restoreJigsawGame({ ...game, placements: twoRight + twoRight }, "beginner", NOW)).toBeNull();
    expect(restoreJigsawGame({ ...game, placements: "0" }, "beginner", NOW)).toBeNull();
    const all = formatPlacements(deal.slotOfPiece.map((slot, piece) => ({ piece, slot })));
    expect(restoreJigsawGame({ ...game, placements: all }, "beginner", NOW)?.state.done).toBe(true);
    expect(restoreJigsawGame(null, "beginner", NOW)).toBeNull();
  });

  it("round-trip through a device store, one game per level", () => {
    const memory = new Map<string, string>();
    const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, v), removeItem: (k: string) => void memory.delete(k) };
    const store = createJigsawSaveStore(() => storage);
    store.write("k", withJigsawGame(null, "beginner", game));
    expect(store.read("k")?.levels.beginner?.dealId).toBe("b05");
    expect(parseSavedJigsawGames("not json")).toBeNull();
    expect(withJigsawGame(store.read("k"), "beginner", null).levels.beginner).toBeUndefined();
  });
});
