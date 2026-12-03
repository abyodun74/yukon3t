import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "@/lib/i18n/dictionaries";
import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { CLUBS } from "@/lib/games/soccer/teams";

// The Penalty Shootout uses ORIGINAL, invented clubs and players only (owner decision): real leagues, clubs, players,
// competitions, governing bodies, stadiums, kit / ball makers and sponsors are licensed or trademarked and never
// appear. This scans the clubs and players (teams.ts), every Games hub wording in all nine languages, the shootout's
// FAQ answers in all nine languages and the shootout's own source files. A best-effort list of the best-known names;
// a new club or player name should be invented, never borrowed.

const REAL = new RegExp(
  [
    // Governing bodies, leagues and competitions.
    "fifa", "uefa", "conmebol", "concacaf", "premier league", "la ?liga", "serie a\\b", "bundesliga", "ligue 1", "eredivisie",
    "\\bmls\\b", "champions league", "europa league", "world cup", "copa del rey", "copa am[eé]rica", "copa libertadores", "fa cup",
    "afcon", "indian super league", "saudi pro league",
    // Clubs.
    "arsenal", "chelsea", "liverpool", "manchester", "tottenham", "everton", "newcastle", "aston villa", "west ham", "real madrid",
    "barcelona", "barça", "atl[eé]tico", "sevilla", "valencia cf", "bayern", "dortmund", "juventus", "\\bac milan\\b",
    "inter milan", "internazionale", "\\bnapoli\\b", "\\broma\\b", "paris saint", "\\bpsg\\b", "olympique", "\\bajax\\b", "benfica",
    "\\bfc porto\\b", "sporting cp", "\\bceltic\\b", "glasgow rangers", "boca juniors", "river plate", "flamengo", "palmeiras",
    "corinthians", "santos fc", "galatasaray", "fenerbah", "al[- ]ahly", "zamalek", "al[- ]hilal", "al[- ]nassr", "kaizer chiefs",
    "orlando pirates", "mamelodi", "mohun bagan", "east bengal", "gor mahia", "young africans",
    // Players (current and historic, best known).
    "messi", "ronaldo", "neymar", "mbapp[eé]", "haaland", "mohamed salah", "harry kane", "bellingham", "pel[eé]\\b", "maradona",
    "beckham", "zidane", "drogba", "eto'?o", "lewandowski", "modri[cć]", "de bruyne", "vin[ií]cius", "yamal", "son heung",
    // Stadiums.
    "wembley", "camp nou", "anfield", "old trafford", "bernab[eé]u", "san siro", "maracan[aã]", "allianz", "signal iduna",
    // Kit, ball and game makers / sponsors.
    "adidas", "\\bnike\\b", "\\bpuma\\b", "umbro", "\\bkappa\\b", "\\bjoma\\b", "mizuno", "\\bea sports\\b", "\\bfc 2\\d\\b", "pes 20",
    "efootball", "konami", "emirates", "etihad", "qatar airways", "jeep", "heineken", "coca[- ]cola", "pepsi",
  ].join("|"),
  "iu",
);

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) strings(v, out);
  return out;
}

const ROOT = process.cwd();
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");

describe("no real football names anywhere in the shootout", () => {
  it("in the invented clubs and players", () => {
    for (const club of CLUBS) {
      for (const text of [club.name, club.short, club.initials, club.keeper.name, ...club.kickers.map((p) => p.name)]) {
        expect(text, club.id).not.toMatch(REAL);
      }
    }
  });

  it.each(SUPPORTED_LOCALES)("in every Games hub wording in %s", (locale) => {
    const d = DICTIONARIES[locale];
    for (const text of strings(d.games)) expect(text, `${locale}: ${text}`).not.toMatch(REAL);
  });

  it("in the shootout's FAQ answers in every language", () => {
    const page = read("src/app/faq/page.tsx");
    const start = page.indexOf('id: "play-soccer"');
    expect(start).toBeGreaterThan(-1);
    expect(page.slice(start, page.indexOf("id: ", start + 10))).not.toMatch(REAL);
    const dir = path.join(ROOT, "src/app/faq/content");
    let found = 0;
    for (const name of readdirSync(dir)) {
      const src = readFileSync(path.join(dir, name), "utf8");
      const at = src.indexOf('"play-soccer": {');
      if (at < 0) continue;
      found++;
      expect(src.slice(at, src.indexOf("\n  },", at)), name).not.toMatch(REAL);
    }
    expect(found).toBe(SUPPORTED_LOCALES.length - 1);
  });

  it("in the shootout's own source files", () => {
    const sources = [
      ...readdirSync(path.join(ROOT, "src/lib/games/soccer"))
        .filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f))
        .map((f) => `src/lib/games/soccer/${f}`),
      ...readdirSync(path.join(ROOT, "src/components/games"))
        .filter((f) => f.startsWith("soccer-"))
        .map((f) => `src/components/games/${f}`),
    ];
    expect(sources.length).toBeGreaterThan(10);
    for (const file of sources) expect(read(file).replace(/\/\/.*$/gm, ""), file).not.toMatch(REAL);
  });
});
