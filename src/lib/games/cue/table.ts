// The two cue tables (Pool and Snooker, Games hub Phase 5), pure and client-safe: sizes, cushions, pocket mouths,
// spots and where a cue ball may be placed. Millimetres, origin at one corner of the playing area, x along the long
// side (the "head" / "baulk" end at x = 0), y across. A cushion is a straight line on the edge of the playing area that
// a ball's centre can't come closer to than its radius; pockets are gaps in those lines, and each end of a cushion is a
// "jaw" point a ball can glance off. A ball whose centre crosses the edge of the playing area (only possible through a
// gap) drops into the nearest pocket. Proportions follow the real tables (a 9 ft pool table, a 12 ft snooker table);
// the pocket mouths are the owner-approved "simple" ones: pool a little over two balls wide in the corners, snooker a
// little wider than real so a phone player isn't punished. Tests: physics.test.ts.

export type CueGameKey = "pool" | "snooker";

export type Point = { x: number; y: number };

/** A cushion: the segment a..b on the edge, with the unit normal pointing into the table. */
export type Cushion = { ax: number; ay: number; bx: number; by: number; nx: number; ny: number };

export type Pocket = { x: number; y: number; kind: "corner" | "side" };

export type TableSpec = {
  game: CueGameKey;
  width: number;
  height: number;
  ballRadius: number;
  cushions: Cushion[];
  jaws: Point[];
  pockets: Pocket[];
};

function buildTable(game: CueGameKey, width: number, height: number, r: number, cornerCut: number, sideHalf: number): TableSpec {
  const W = width;
  const H = height;
  const c = cornerCut;
  const s = sideHalf;
  const cushions: Cushion[] = [
    // Bottom edge (y = 0), normal +y: two halves either side of the middle pocket.
    { ax: c, ay: 0, bx: W / 2 - s, by: 0, nx: 0, ny: 1 },
    { ax: W / 2 + s, ay: 0, bx: W - c, by: 0, nx: 0, ny: 1 },
    // Top edge (y = H), normal -y.
    { ax: c, ay: H, bx: W / 2 - s, by: H, nx: 0, ny: -1 },
    { ax: W / 2 + s, ay: H, bx: W - c, by: H, nx: 0, ny: -1 },
    // Short ends: x = 0 (normal +x) and x = W (normal -x).
    { ax: 0, ay: c, bx: 0, by: H - c, nx: 1, ny: 0 },
    { ax: W, ay: c, bx: W, by: H - c, nx: -1, ny: 0 },
  ];
  const jaws: Point[] = [];
  for (const k of cushions) jaws.push({ x: k.ax, y: k.ay }, { x: k.bx, y: k.by });
  const pockets: Pocket[] = [
    { x: 0, y: 0, kind: "corner" },
    { x: W / 2, y: 0, kind: "side" },
    { x: W, y: 0, kind: "corner" },
    { x: 0, y: H, kind: "corner" },
    { x: W / 2, y: H, kind: "side" },
    { x: W, y: H, kind: "corner" },
  ];
  return { game, width: W, height: H, ballRadius: r, cushions, jaws, pockets };
}

const POOL_R = 28.5;
const SNOOKER_R = 26.25;

/** A 9 ft pool table: 2540 x 1270 mm, 57 mm balls; corner mouths ~4.1 ball radii, middle ~4.6. */
export const POOL_TABLE: TableSpec = buildTable("pool", 2540, 1270, POOL_R, 2.9 * POOL_R, 2.3 * POOL_R);
/** A 12 ft snooker table: 3569 x 1778 mm, 52.5 mm balls; corner mouths ~3.5 ball radii, middle ~4. */
export const SNOOKER_TABLE: TableSpec = buildTable("snooker", 3569, 1778, SNOOKER_R, 2.5 * SNOOKER_R, 2.0 * SNOOKER_R);

export function tableFor(game: CueGameKey): TableSpec {
  return game === "pool" ? POOL_TABLE : SNOOKER_TABLE;
}

// ---------- Pool spots ----------

/** The head string (pool): the break and nothing else is played from behind it (the "kitchen", x <= this). */
export const POOL_HEAD_STRING_X = POOL_TABLE.width / 4;
/** The foot spot (pool): the apex of the rack, and where an 8 potted on the break comes back. */
export const POOL_FOOT_SPOT: Point = { x: (POOL_TABLE.width * 3) / 4, y: POOL_TABLE.height / 2 };

// ---------- Snooker spots ----------

/** The baulk line and the D (snooker): a half circle on the baulk side of the line, centred on its middle. */
export const SNOOKER_BAULK_X = 737;
export const SNOOKER_D_RADIUS = 292;

/** The six colours' spots, in the order they are cleared at the end (yellow first, black last). */
export const SNOOKER_COLOUR_SPOTS: readonly Point[] = [
  { x: SNOOKER_BAULK_X, y: SNOOKER_TABLE.height / 2 - SNOOKER_D_RADIUS }, // yellow
  { x: SNOOKER_BAULK_X, y: SNOOKER_TABLE.height / 2 + SNOOKER_D_RADIUS }, // green
  { x: SNOOKER_BAULK_X, y: SNOOKER_TABLE.height / 2 }, // brown
  { x: SNOOKER_TABLE.width / 2, y: SNOOKER_TABLE.height / 2 }, // blue
  { x: (SNOOKER_TABLE.width * 3) / 4, y: SNOOKER_TABLE.height / 2 }, // pink
  { x: SNOOKER_TABLE.width - 324, y: SNOOKER_TABLE.height / 2 }, // black
];

// ---------- Where a cue ball may be placed (ball in hand) ----------

/** "kitchen": pool break, behind the head string; "table": anywhere (pool, after a foul); "d": inside the D (snooker). */
export type PlacementArea = "kitchen" | "table" | "d";

/** Whether (x, y) is inside a placement area (on the cloth, clear of the cushions). Ball overlap is checked apart. */
export function insideArea(spec: TableSpec, area: PlacementArea, x: number, y: number): boolean {
  const r = spec.ballRadius;
  if (!(x >= r && x <= spec.width - r && y >= r && y <= spec.height - r)) return false;
  if (area === "table") return true;
  if (area === "kitchen") return x <= POOL_HEAD_STRING_X;
  const dx = x - SNOOKER_BAULK_X;
  const dy = y - spec.height / 2;
  return x <= SNOOKER_BAULK_X && dx * dx + dy * dy <= SNOOKER_D_RADIUS * SNOOKER_D_RADIUS;
}

/** A sensible default spot for the cue ball in an area (the board starts placement here). */
export function defaultPlacement(spec: TableSpec, area: PlacementArea): Point {
  if (area === "kitchen") return { x: Math.round(POOL_HEAD_STRING_X * 0.6), y: Math.round(spec.height / 2) };
  if (area === "d") return { x: SNOOKER_BAULK_X - 120, y: Math.round(spec.height / 2 + SNOOKER_D_RADIUS / 2) };
  return { x: Math.round(spec.width / 4), y: Math.round(spec.height / 2) };
}
