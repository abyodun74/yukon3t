import { CHESS_PIECE_COLORS } from "@/lib/games/chess/palette";

// The chess pieces (Games hub Phase 4): six simple silhouettes drawn for this app (not a copy of any published set),
// each a different shape so a piece is recognised by its outline, never by colour alone: a pawn (a ball on a cone), a
// knight (a horse's head in profile), a bishop (a mitre with a ball on top), a rook (a tower with battlements), a queen
// (a crown of five points) and a king (a cross on a crown). White's are a light fill with a dark outline, Black's a
// dark fill with a light line (palette.ts, contrast-tested). Decorative only: every square carries its own text label.

export type PieceKind = "pawn" | "knight" | "bishop" | "rook" | "queen" | "king";

/** One path per piece, in a 100 x 100 box. */
const PIECE_PATHS: Record<PieceKind, string> = {
  pawn: "M50 15a13 13 0 1 0 .01 0ZM41 41h18l7 31H34ZM25 74h50v12H25Z",
  knight: "M31 72c0-12 6-18 13-25-8 2-15 1-20-4l15-19c4-6 11-10 19-9 13 2 20 15 19 31-1 9-4 17-4 26ZM56 27a3.5 3.5 0 1 0 .01 0ZM25 74h50v12H25Z",
  bishop: "M50 10a6 6 0 1 0 .01 0ZM50 22c13 9 19 21 15 34H35c-4-13 2-25 15-34ZM48 30h4v14h-4ZM39 59h22l4 13H35ZM25 74h50v12H25Z",
  rook: "M25 18h11v8h7v-8h14v8h7v-8h11v20l-8 6v28H33V44l-8-6ZM23 74h54v12H23Z",
  queen: "M17 26l12 40h42l12-40-17 17-6-25-10 23-10-23-6 25ZM29 69h42v4H29ZM23 75h54v11H23Z",
  king: "M46 7h8v8h8v8h-8v9h-8v-9h-8v-8h8ZM28 35h44l-8 31H36ZM31 69h38v4H31ZM23 75h54v11H23Z",
};

/** Decorative crown/tip balls, so the queen's five points read at a glance. */
const QUEEN_BALLS: [number, number][] = [
  [17, 24],
  [35, 16],
  [50, 18],
  [65, 16],
  [83, 24],
];

export function ChessPieceIcon({ kind, side, className }: { kind: PieceKind; side: "white" | "black"; className?: string }) {
  const colors = CHESS_PIECE_COLORS[side];
  const stroke = colors.line;
  const strokeWidth = side === "white" ? 4 : 2.5;
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" className={className}>
      <path d={PIECE_PATHS[kind]} fill={colors.fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round" fillRule="evenodd" />
      {kind === "queen" &&
        QUEEN_BALLS.map(([cx, cy]) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="5" fill={colors.fill} stroke={stroke} strokeWidth={strokeWidth} />
        ))}
    </svg>
  );
}

export const PIECE_KINDS: readonly PieceKind[] = ["pawn", "knight", "bishop", "rook", "queen", "king"];

/** The engine's piece type (1 pawn .. 6 king) as a kind. */
export function pieceKindOf(type: number): PieceKind {
  return PIECE_KINDS[Math.max(0, Math.min(5, type - 1))];
}
