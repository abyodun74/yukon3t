import { describe, expect, it } from "vitest";
import { dealSeed, DEAL_TICKET_MAX_AGE_MS } from "@/lib/games/deals";
import { seededRandom } from "@/lib/games/seeded";
import { savedGameKey, clearSavedGamesForUser, type StorageLike } from "@/lib/games/device-save";
import { puzzleIdFor, type GameDifficulty } from "@/lib/games/progress";
import { SOCCER_BOT_VERSION } from "@/lib/games/soccer/bot";
import { formatDive, formatKick, SHOOTOUT_MAX_KICKS } from "@/lib/games/soccer/shootout";
import {
  computerChoice,
  isClearedSoccerGame,
  newSoccerSolo,
  playerRole,
  replaySoccerSolo,
  soccerSoloOutcome,
  soloChoice,
  SOCCER_SOLO_MAX_PLAYER_CHOICES,
  type SoccerSolo,
} from "@/lib/games/soccer/solo";
import { createSoccerSaveStore, restoreSoccerGame, withSoccerGame } from "@/lib/games/soccer/saved";

// Solo shootouts: the live game (board) and the server's replay agree on every seeded game (fuzz over every level);
// a clear is a finished shootout the player took; a draw or a computer win clears nothing; tokens of the wrong kind,
// after the end or beyond the cap are refused; replays stay far under the 2 s guard; saved games restore by replay.

const LEVELS: GameDifficulty[] = ["beginner", "intermediate", "expert"];

function randomToken(solo: SoccerSolo, random: () => number): string {
  return playerRole(solo) === "kick"
    ? formatKick({ col: Math.floor(random() * 7), row: Math.floor(random() * 3), power: 1 + Math.floor(random() * 9), curl: Math.floor(random() * 7) - 3 })
    : formatDive({ col: Math.floor(random() * 3), row: Math.floor(random() * 2) });
}

function playLive(level: GameDifficulty, seed: number, random: () => number): SoccerSolo {
  const solo = newSoccerSolo(level, seed);
  while (playerRole(solo)) expect(soloChoice(solo, randomToken(solo, random))).toBe(true);
  return solo;
}

describe("replay equals live", () => {
  it.each(LEVELS)("over 300 seeded %s games", (level) => {
    let cleared = 0;
    for (let n = 0; n < 300; n++) {
      const seed = dealSeed("soccer", puzzleIdFor(level, (n % 99) + 1)) ^ n;
      const live = playLive(level, seed, seededRandom(n * 31 + 7));
      const replay = replaySoccerSolo(level, seed, live.tokens);
      expect(replay).not.toBeNull();
      expect(replay!.state).toEqual(live.state);
      expect(isClearedSoccerGame(level, seed, live.tokens)).toBe(soccerSoloOutcome(live) === "cleared");
      if (soccerSoloOutcome(live) === "cleared") cleared++;
    }
    expect(cleared).toBeGreaterThan(0);
  });
});

describe("the solo game", () => {
  it("has the player kick first, then dive, one token per kick", () => {
    const solo = newSoccerSolo("beginner", 99);
    expect(playerRole(solo)).toBe("kick");
    expect("dive" in computerChoice(solo)!).toBe(true);
    expect(soloChoice(solo, "D10")).toBe(false);
    expect(soloChoice(solo, "K027d")).toBe(true);
    expect(playerRole(solo)).toBe("dive");
    expect("kick" in computerChoice(solo)!).toBe(true);
    expect(soloChoice(solo, "K027d")).toBe(false);
    expect(soloChoice(solo, "D10")).toBe(true);
    expect(solo.tokens).toEqual(["K027d", "D10"]);
    expect(SOCCER_SOLO_MAX_PLAYER_CHOICES).toBe(SHOOTOUT_MAX_KICKS);
  });

  it("refuses a token after the end, unfinished games, and malformed lists", () => {
    const live = playLive("intermediate", 4242, seededRandom(5));
    expect(replaySoccerSolo("intermediate", 4242, [...live.tokens, "K327d"])).toBeNull();
    expect(isClearedSoccerGame("intermediate", 4242, live.tokens.slice(0, 3))).toBe(false);
    expect(isClearedSoccerGame("intermediate", 4242, [])).toBe(false);
    expect(replaySoccerSolo("intermediate", 4242, ["X"])).toBeNull();
    expect(replaySoccerSolo("intermediate", 4242, Array.from({ length: SHOOTOUT_MAX_KICKS + 1 }, () => "K327d"))).toBeNull();
  });

  it("depends on the level: the same tokens are judged against that level's computer", () => {
    let differs = 0;
    for (let n = 0; n < 60; n++) {
      const live = playLive("beginner", n * 13, seededRandom(n));
      const again = replaySoccerSolo("expert", n * 13, live.tokens);
      if (!again || JSON.stringify(again.state) !== JSON.stringify(live.state)) differs++;
    }
    expect(differs).toBeGreaterThan(30);
  });

  it("replays the longest games far under the 2 s guard", () => {
    let worst = 0;
    for (const level of LEVELS) {
      for (let n = 0; n < 200; n++) {
        const live = playLive(level, n * 101, seededRandom(n + 1));
        const start = performance.now();
        replaySoccerSolo(level, n * 101, live.tokens);
        worst = Math.max(worst, performance.now() - start);
      }
    }
    expect(worst).toBeLessThan(2000);
  });
});

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
}

describe("saved solo shootouts", () => {
  const now = Date.now();
  const base = (tokens: string) => ({ dealId: "b03", ticket: "t".repeat(40), receivedAt: now - 1000, bot: SOCCER_BOT_VERSION, club: "lanternBay", tokens });

  it("restores a game in progress by replaying it, and drops anything that doesn't replay", () => {
    const seed = dealSeed("soccer", "b03");
    const solo = newSoccerSolo("beginner", seed);
    soloChoice(solo, "K105d");
    soloChoice(solo, "D01");
    const kept = restoreSoccerGame(base(solo.tokens.join(" ")), "beginner", now);
    expect(kept?.solo.state).toEqual(solo.state);
    expect(restoreSoccerGame(base("D01"), "beginner", now)).toBeNull();
    expect(restoreSoccerGame(base(""), "beginner", now)).toBeNull();
    expect(restoreSoccerGame({ ...base("K105d"), bot: SOCCER_BOT_VERSION + 1 }, "beginner", now)).toBeNull();
    expect(restoreSoccerGame({ ...base("K105d"), club: "realClub" }, "beginner", now)).toBeNull();
    expect(restoreSoccerGame({ ...base("K105d"), receivedAt: now - DEAL_TICKET_MAX_AGE_MS }, "beginner", now)).toBeNull();
    expect(restoreSoccerGame(base("K105d"), "intermediate", now)).toBeNull();
  });

  it("keeps one game per level per person, and sign-out forgets it", () => {
    const storage = memoryStorage();
    const store = createSoccerSaveStore(() => storage);
    const key = savedGameKey("soccer", "u1");
    expect(key).toBe("yukon3t.games.soccer.v1:u1");
    store.write(key, withSoccerGame(null, "beginner", base("K105d")));
    expect(store.read(key)?.levels.beginner?.tokens).toBe("K105d");
    store.write(key, withSoccerGame(store.read(key), "beginner", null));
    expect(store.read(key)?.levels.beginner).toBeUndefined();
    store.write(key, withSoccerGame(null, "beginner", base("K105d")));
    clearSavedGamesForUser("u1", () => storage);
    expect(storage.map.has(key)).toBe(false);
    storage.setItem(key, "{not json");
    expect(store.read(key)).toBeNull();
  });
});
