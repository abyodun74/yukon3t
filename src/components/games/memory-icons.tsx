import type { ReactNode } from "react";
import { MEMORY_CARD_COLORS, MEMORY_ICON_COLORS, type MemoryIconKey } from "@/lib/games/memory/icons";

// Memory Pairs' pictures: original inline SVG drawn for this game on a 48 × 48 grid (no external art, font or
// library). Each has its own silhouette, so shape alone tells two cards apart; every picture is outlined in the same
// dark ink and filled with its own colour (src/lib/games/memory/icons.ts, contrast-tested). Decorative to assistive
// technology: the card that shows one carries its name (aria-label from the dictionary).

const INK = MEMORY_CARD_COLORS.ink;
const LIGHT = MEMORY_CARD_COLORS.light;
const FACE = MEMORY_CARD_COLORS.face;

function polygon(points: Array<[number, number]>): string {
  return points.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
}

function starPoints(cx: number, cy: number, outer: number, inner: number, tips: number): Array<[number, number]> {
  return Array.from({ length: tips * 2 }, (_, i) => {
    const r = i % 2 === 0 ? outer : inner;
    const angle = -Math.PI / 2 + (i * Math.PI) / tips;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  });
}

function sunRays(): ReactNode {
  return Array.from({ length: 8 }, (_, i) => {
    const a = (i * Math.PI) / 4;
    const tip: [number, number] = [24 + 21 * Math.cos(a), 24 + 21 * Math.sin(a)];
    const left: [number, number] = [24 + 13 * Math.cos(a - 0.22), 24 + 13 * Math.sin(a - 0.22)];
    const right: [number, number] = [24 + 13 * Math.cos(a + 0.22), 24 + 13 * Math.sin(a + 0.22)];
    return <polygon key={i} points={polygon([left, tip, right])} />;
  });
}

function flowerPetals(): ReactNode {
  return Array.from({ length: 5 }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
    return <circle key={i} cx={24 + 10 * Math.cos(a)} cy={24 + 10 * Math.sin(a)} r={7.5} />;
  });
}

function snowflakeArms(): ReactNode {
  return [0, 60, 120].map((deg) => (
    <g key={deg} transform={`rotate(${deg} 24 24)`}>
      <path d="M24 5 L24 43 M18 9 L24 14 L30 9 M18 39 L24 34 L30 39" />
    </g>
  ));
}

/** Drawings: shapes take the picture's colour as fill and the ink as outline unless they say otherwise. */
const DRAWINGS: Record<MemoryIconKey, () => ReactNode> = {
  sun: () => (
    <>
      {sunRays()}
      <circle cx="24" cy="24" r="9.5" />
    </>
  ),
  moon: () => <path d="M23.3 9.06 A15 15 0 1 0 36 29.4 A12 12 0 0 1 23.3 9.06 Z" />,
  star: () => <polygon points={polygon(starPoints(24, 25.5, 19, 8, 5))} />,
  heart: () => <path d="M24 41 L8.5 25.5 A8.6 8.6 0 0 1 24 14 A8.6 8.6 0 0 1 39.5 25.5 Z" />,
  leaf: () => (
    <>
      <path d="M9 39 C9 18 22 8 40 8 C40 27 30 39 9 39 Z" />
      <path d="M12 36 L33 15" fill="none" />
    </>
  ),
  fish: () => (
    <>
      <polygon points="33,24 44,14 44,34" />
      <ellipse cx="21" cy="24" rx="14" ry="9.5" />
      <circle cx="14" cy="22" r="2" fill={INK} stroke="none" />
    </>
  ),
  drop: () => <path d="M24 5 C24 5 11 20 11 30 A13 13 0 0 0 37 30 C37 20 24 5 24 5 Z" />,
  flower: () => (
    <>
      {flowerPetals()}
      <circle cx="24" cy="24" r="6" fill={LIGHT} />
    </>
  ),
  tree: () => (
    <>
      <rect x="21" y="33" width="6" height="10" fill={MEMORY_ICON_COLORS.mug} />
      <polygon points="24,4 36,19 30.5,19 41,33 7,33 17.5,19 12,19" />
    </>
  ),
  mushroom: () => (
    <>
      <path d="M18 26 L18 40 Q18 43 21 43 L27 43 Q30 43 30 40 L30 26 Z" fill={LIGHT} />
      <path d="M5 27 A19 17 0 0 1 43 27 Z" />
      <circle cx="16" cy="19" r="3" fill={FACE} />
      <circle cx="28" cy="14" r="2.5" fill={FACE} />
      <circle cx="33" cy="22" r="2.5" fill={FACE} />
    </>
  ),
  house: () => (
    <>
      <rect x="10" y="22" width="28" height="20" />
      <polygon points="24,6 43,23 5,23" />
      <rect x="20" y="30" width="8" height="12" fill={LIGHT} />
    </>
  ),
  key: () => (
    <>
      <path d="M22 21 L43 21 L43 27 L40 27 L40 32 L35 32 L35 27 L22 27 Z" />
      <circle cx="14" cy="24" r="9" />
      <circle cx="12" cy="24" r="3" fill={FACE} />
    </>
  ),
  bell: () => (
    <>
      <circle cx="24" cy="40" r="3.5" />
      <path d="M24 6 C15 6 12 14 12 23 L12 31 L7 36 L41 36 L36 31 L36 23 C36 14 33 6 24 6 Z" />
    </>
  ),
  umbrella: () => (
    <>
      <path d="M24 24 L24 39 A4 4 0 0 1 16 39" fill="none" strokeWidth="3" />
      <path d="M5 25 A19 19 0 0 1 43 25 Q39.8 21 36.6 25 Q33.4 21 30.2 25 Q27 21 24 25 Q21 21 17.8 25 Q14.6 21 11.4 25 Q8.2 21 5 25 Z" />
    </>
  ),
  anchor: () => (
    <g fill="none" strokeWidth="5" stroke={MEMORY_ICON_COLORS.anchor}>
      <circle cx="24" cy="9" r="4.5" />
      <path d="M24 14 L24 41 M15 20 L33 20 M8 29 A16 16 0 0 0 40 29" />
      <path d="M5 31 L8 26 L12 31" strokeWidth="3" />
      <path d="M36 31 L40 26 L43 31" strokeWidth="3" />
    </g>
  ),
  cloud: () => <path d="M13 37 A8 8 0 0 1 12 21 A11.5 11.5 0 0 1 33.5 17 A9.5 9.5 0 0 1 36 37 Z" />,
  bolt: () => <polygon points="28,3 9,27 21.5,27 17,45 39,19 26.5,19 32,3" />,
  apple: () => (
    <>
      <path d="M24 15 L25 6" fill="none" strokeWidth="3" />
      <ellipse cx="31" cy="9" rx="5" ry="2.8" transform="rotate(-25 31 9)" fill={MEMORY_ICON_COLORS.leaf} />
      <path d="M24 16 C16 10 7 15 8 26 C9 37 16 44 24 41 C32 44 39 37 40 26 C41 15 32 10 24 16 Z" />
    </>
  ),
  mug: () => (
    <>
      <path d="M32 20 L36 20 A6 6 0 0 1 36 32 L32 32" fill="none" strokeWidth="4" stroke={MEMORY_ICON_COLORS.mug} />
      <rect x="9" y="15" width="24" height="27" rx="3" />
      <path d="M15 4 Q18 7.5 15 11 M21 4 Q24 7.5 21 11 M27 4 Q30 7.5 27 11" fill="none" strokeWidth="2.5" />
    </>
  ),
  note: () => (
    <>
      <polygon points="17,11 40,5 40,12 17,18" />
      <rect x="17" y="11" width="3.5" height="26" />
      <rect x="36.5" y="6" width="3.5" height="27" />
      <ellipse cx="14" cy="37" rx="6" ry="4.5" />
      <ellipse cx="33" cy="33" rx="6" ry="4.5" />
    </>
  ),
  crown: () => (
    <>
      <polygon points="6,35 6,14 16,24 24,8 32,24 42,14 42,35" />
      <rect x="6" y="35" width="36" height="6" />
      <circle cx="24" cy="28" r="3" fill={LIGHT} />
    </>
  ),
  snowflake: () => (
    <g fill="none" strokeWidth="3.5" stroke={MEMORY_ICON_COLORS.snowflake}>
      {snowflakeArms()}
    </g>
  ),
  boat: () => (
    <>
      <polygon points="24,5 24,29 9,29" />
      <polygon points="27,10 39,29 27,29" fill={LIGHT} />
      <polygon points="5,32 43,32 36,42 12,42" />
    </>
  ),
  gem: () => (
    <>
      <polygon points="14,9 34,9 43,20 24,43 5,20" />
      <path d="M5 20 L43 20 M14 9 L19 20 L24 43 L29 20 L34 9" fill="none" />
    </>
  ),
};

/** One picture, drawn at the size of its box. Hidden from assistive technology (the card carries the name). */
export function MemoryIcon({ icon, className }: { icon: MemoryIconKey; className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={className}
      fill={MEMORY_ICON_COLORS[icon]}
      stroke={INK}
      strokeWidth={2}
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {DRAWINGS[icon]()}
    </svg>
  );
}
