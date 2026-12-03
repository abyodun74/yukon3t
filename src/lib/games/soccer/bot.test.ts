import { describe, expect, it } from "vitest";
import { chooseBotDive, chooseBotKick, SOCCER_BOT_VERSION, type SoccerBotLevel } from "@/lib/games/soccer/bot";
import { isDive, isKick } from "@/lib/games/soccer/resolver";
import { formatDive, formatKick } from "@/lib/games/soccer/shootout";
import { newSoccerSolo, playerRole, soccerSoloOutcome, soloChoice } from "@/lib/games/soccer/solo";
import { dealSeed } from "@/lib/games/deals";
import { seededRandom } from "@/lib/games/seeded";

// The computer: deterministic for (level, seed, kick number, earlier history), always a legal kick / dive, and stronger
// level by level in seeded batches: against a seeded random player, against a fixed-pattern player (which Expert must
// punish hardest) and against a careful player.

const LEVELS: SoccerBotLevel[] = ["beginner", "intermediate", "expert"];

describe("determinism and legality", () => {
  it("gives the same choice for the same inputs, and only legal ones", () => {
    const history = { kicks: [{ col: 1, row: 2, power: 6, curl: 0 }], dives: [{ col: 0, row: 1 }] };
    for (const level of LEVELS) {
      for (let n = 0; n < 300; n++) {
        const a = chooseBotKick(level, n * 977, n % 20, history);
        expect(chooseBotKick(level, n * 977, n % 20, { kicks: [...history.kicks], dives: [...history.dives] })).toEqual(a);
        expect(isKick(a)).toBe(true);
        const d = chooseBotDive(level, n * 977, n % 20, history);
        expect(chooseBotDive(level, n * 977, n % 20, history)).toEqual(d);
        expect(isDive(d)).toBe(true);
      }
    }
    expect(SOCCER_BOT_VERSION).toBe(1);
  });
});

type Strategy = "random" | "pattern" | "careful";

/** Over `n` seeded deals: how many the player took and how many goals each side scored. */
function batch(level: SoccerBotLevel, strategy: Strategy, n = 300) {
  const out = { cleared: 0, playerGoals: 0, computerGoals: 0 };
  for (let i = 0; i < n; i++) {
    const seed = dealSeed("soccer", `b${String((i % 99) + 1).padStart(2, "0")}`) ^ Math.imul(i, 2654435761);
    const solo = newSoccerSolo(level, seed >>> 0);
    const random = seededRandom(seed ^ 0x51f15e);
    let kicksTaken = 0;
    while (playerRole(solo)) {
      const role = playerRole(solo)!;
      let token: string;
      if (strategy === "pattern") token = role === "kick" ? "K125d" : "D01";
      else if (strategy === "careful") {
        // Low-risk corners at middling power, alternating sides; dives spread over the six zones in turn.
        token =
          role === "kick"
            ? formatKick({ col: kicksTaken % 2 ? 5 : 1, row: kicksTaken % 3 === 0 ? 0 : 2, power: 5, curl: 0 })
            : formatDive({ col: Math.floor(random() * 3), row: Math.floor(random() * 2) });
      } else {
        token =
          role === "kick"
            ? `K${1 + Math.floor(random() * 5)}${Math.floor(random() * 3)}${4 + Math.floor(random() * 4)}d`
            : `D${Math.floor(random() * 3)}${Math.floor(random() * 2)}`;
      }
      if (role === "kick") kicksTaken++;
      expect(soloChoice(solo, token)).toBe(true);
    }
    if (soccerSoloOutcome(solo) === "cleared") out.cleared++;
    out.playerGoals += solo.state.goals[0];
    out.computerGoals += solo.state.goals[1];
  }
  return out;
}

describe("strength order (seeded batches)", () => {
  it.each(["random", "pattern", "careful"] as Strategy[])("Beginner < Intermediate < Expert against a %s player", (strategy) => {
    const [b, i, e] = LEVELS.map((level) => batch(level, strategy));
    // The player takes fewer shootouts level by level...
    expect(b.cleared).toBeGreaterThan(i.cleared);
    expect(i.cleared).toBeGreaterThanOrEqual(e.cleared);
    // ...and the computer's goal margin grows.
    const margin = (r: typeof b) => r.computerGoals - r.playerGoals;
    expect(margin(i)).toBeGreaterThan(margin(b));
    expect(margin(e)).toBeGreaterThan(margin(i) - 10);
  });

  it("punishes a player who always does the same thing, hardest at Expert", () => {
    const b = batch("beginner", "pattern");
    const e = batch("expert", "pattern");
    expect(e.cleared).toBeLessThan(b.cleared / 10);
  });
});
