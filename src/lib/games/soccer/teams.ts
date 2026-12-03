// The clubs and players of the Penalty Shootout (Games hub Phase 7), pure and client-safe. EVERYTHING HERE IS INVENTED
// (owner decision): the towns, club names, player names, kit colours and crests are original and fictional. No real
// league, club, player, badge, kit design, stadium or sponsor is used or imitated (those are licensed / trademarked);
// soccer-names.test.ts scans this file and every games wording for real club, league, competition and brand names.
// Clubs and players are visual only: they never change how a kick is resolved (resolver.ts), and a player is never told
// apart by colour alone (every shirt carries a number, every crest the club's initials). Club names are proper nouns,
// kept as they are in every language. Tests: teams.test.ts (contrast, uniqueness), soccer-names.test.ts.

export type CrestShape = "shield" | "round" | "diamond";
export type CrestMark = "stripe" | "chevron" | "star" | "wave" | "ring" | "cross";

export type ClubPlayer = { number: number; name: string };

export type Club = {
  id: string;
  /** The full, invented name ("Lantern Bay Comets"). */
  name: string;
  /** What the commentary line calls it ("Comets"). */
  short: string;
  /** Initials on the crest. */
  initials: string;
  kit: { shirt: string; trim: string; shorts: string; number: string; keeperShirt: string; keeperNumber: string };
  crest: { shape: CrestShape; mark: CrestMark };
  /** Penalty takers in order (sudden death goes round again). */
  kickers: readonly ClubPlayer[];
  keeper: ClubPlayer;
};

export const CLUBS: readonly Club[] = [
  {
    id: "lanternBay",
    name: "Lantern Bay Comets",
    short: "Comets",
    initials: "LBC",
    kit: { shirt: "#1b2a6b", trim: "#f2c230", shorts: "#f4f4f5", number: "#ffffff", keeperShirt: "#7c2d12", keeperNumber: "#ffffff" },
    crest: { shape: "shield", mark: "star" },
    kickers: [
      { number: 9, name: "Arlo Brannock" },
      { number: 7, name: "Desmond Quell" },
      { number: 10, name: "Kofi Ambersley" },
      { number: 4, name: "Ilya Fenwright" },
      { number: 11, name: "Rafa Tolliver" },
    ],
    keeper: { number: 1, name: "Bram Hollowell" },
  },
  {
    id: "brindlemoor",
    name: "Brindlemoor Otters",
    short: "Otters",
    initials: "BO",
    kit: { shirt: "#0f766e", trim: "#e6f4f1", shorts: "#134e4a", number: "#ffffff", keeperShirt: "#4c1d95", keeperNumber: "#ffffff" },
    crest: { shape: "round", mark: "wave" },
    kickers: [
      { number: 8, name: "Sami Wrenfield" },
      { number: 9, name: "Jonah Marrowby" },
      { number: 6, name: "Luca Brightwater" },
      { number: 11, name: "Emeka Dunmore" },
      { number: 5, name: "Ravi Calloway" },
    ],
    keeper: { number: 1, name: "Otto Fenmarsh" },
  },
  {
    id: "kestrelPoint",
    name: "Kestrel Point Kites",
    short: "Kites",
    initials: "KPK",
    kit: { shirt: "#f97316", trim: "#111827", shorts: "#111827", number: "#111111", keeperShirt: "#1e3a8a", keeperNumber: "#ffffff" },
    crest: { shape: "diamond", mark: "chevron" },
    kickers: [
      { number: 10, name: "Mateo Quarrington" },
      { number: 9, name: "Idris Halloway" },
      { number: 7, name: "Finn Ashcombe" },
      { number: 8, name: "Yusuf Brackwell" },
      { number: 3, name: "Theo Larkspur" },
    ],
    keeper: { number: 13, name: "Kasimir Dalewood" },
  },
  {
    id: "glimmerford",
    name: "Glimmerford Fireflies",
    short: "Fireflies",
    initials: "GF",
    kit: { shirt: "#6b21a8", trim: "#fde047", shorts: "#3b0764", number: "#ffffff", keeperShirt: "#065f46", keeperNumber: "#ffffff" },
    crest: { shape: "round", mark: "ring" },
    kickers: [
      { number: 11, name: "Ade Lumley" },
      { number: 9, name: "Soren Glasswick" },
      { number: 7, name: "Paolo Thornbury" },
      { number: 10, name: "Kenji Mallory" },
      { number: 4, name: "Elias Brookhart" },
    ],
    keeper: { number: 1, name: "Tomas Weatherby" },
  },
  {
    id: "saltmarsh",
    name: "Saltmarsh Puffins",
    short: "Puffins",
    initials: "SP",
    kit: { shirt: "#f5f5f4", trim: "#b91c1c", shorts: "#1f2937", number: "#b91c1c", keeperShirt: "#f59e0b", keeperNumber: "#111111" },
    crest: { shape: "shield", mark: "cross" },
    kickers: [
      { number: 9, name: "Callum Saltire" },
      { number: 10, name: "Diego Fairweather" },
      { number: 8, name: "Amadou Rookwood" },
      { number: 7, name: "Bastian Merriwell" },
      { number: 5, name: "Hugo Pennard" },
    ],
    keeper: { number: 22, name: "Leif Harrowgate" },
  },
  {
    id: "thistlewick",
    name: "Thistlewick Badgers",
    short: "Badgers",
    initials: "TB",
    kit: { shirt: "#111827", trim: "#facc15", shorts: "#f4f4f5", number: "#facc15", keeperShirt: "#be185d", keeperNumber: "#ffffff" },
    crest: { shape: "diamond", mark: "stripe" },
    kickers: [
      { number: 7, name: "Omar Heathcote" },
      { number: 9, name: "Pavel Grindle" },
      { number: 10, name: "Joel Amberton" },
      { number: 11, name: "Tariq Fennimore" },
      { number: 6, name: "Marlon Quickfall" },
    ],
    keeper: { number: 1, name: "Ezra Holmwood" },
  },
];

export function clubById(id: string): Club | null {
  return CLUBS.find((c) => c.id === id) ?? null;
}

export function isClubId(id: unknown): id is string {
  return typeof id === "string" && CLUBS.some((c) => c.id === id);
}

/** The computer's club for a deal: seeded by the deal, never the player's own. */
export function opponentClub(playerClubId: string, seed: number): Club {
  const others = CLUBS.filter((c) => c.id !== playerClubId);
  return others[(seed >>> 0) % others.length];
}

/** Who takes a side's n-th kick (0-based count of that side's kicks): the five takers in turn. */
export function kickerFor(club: Club, nthKick: number): ClubPlayer {
  return club.kickers[nthKick % club.kickers.length];
}
