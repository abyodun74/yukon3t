"use client";

import { RANK_INDEX, SUIT_SYMBOL, cardRank, cardSuit } from "@/lib/games/blackjack/cards";
import { BJ_COLORS, suitInk } from "@/lib/games/blackjack/palette";

// One playing card for Blackjack (Games hub Phase 10): an original, plain SVG face (no deck artwork, no picture-card
// illustrations): the index (A, 2-10, J, Q, K) and the suit's symbol AND its letter in two corners, a large suit symbol
// in the middle, red or black ink as an extra cue only. A face-down card is a plain patterned back. Each card is a
// labelled image ("7 of hearts"); the slide-in tween is off under reduced motion (.bj-card-in in globals.css).

export function BlackjackCard({ card, label, suitLetter, hidden = false, hiddenLabel }: { card: number; label: string; suitLetter: string; hidden?: boolean; hiddenLabel: string }) {
  if (hidden) {
    return (
      <svg role="img" aria-label={hiddenLabel} viewBox="0 0 60 84" className="bj-card bj-card-in h-[5.25rem] w-[3.75rem] shrink-0 sm:h-28 sm:w-20">
        <rect x="0.75" y="0.75" width="58.5" height="82.5" rx="6" fill={BJ_COLORS.back} stroke={BJ_COLORS.border} strokeWidth="1.5" />
        <rect x="5" y="5" width="50" height="74" rx="4" fill="none" stroke={BJ_COLORS.backPattern} strokeWidth="1.5" />
        {Array.from({ length: 7 }, (_, i) => (
          <path key={i} d={`M ${5 + i * 8} 5 L ${5 + i * 8 + 20} 79`} stroke={BJ_COLORS.backPattern} strokeWidth="1" opacity="0.6" />
        ))}
      </svg>
    );
  }
  const suit = cardSuit(card);
  const ink = suitInk(suit);
  const index = RANK_INDEX[cardRank(card)];
  const symbol = SUIT_SYMBOL[suit];
  return (
    <svg role="img" aria-label={label} viewBox="0 0 60 84" className="bj-card bj-card-in h-[5.25rem] w-[3.75rem] shrink-0 sm:h-28 sm:w-20">
      <rect x="0.75" y="0.75" width="58.5" height="82.5" rx="6" fill={BJ_COLORS.face} stroke={BJ_COLORS.border} strokeWidth="1.5" />
      <g fill={ink} fontFamily="system-ui, sans-serif" fontWeight="700">
        <text x="5" y="15" fontSize="13">
          {index}
        </text>
        <text x="5" y="27" fontSize="11">
          {symbol}
        </text>
        <text x="5" y="37" fontSize="8">
          {suitLetter}
        </text>
        <text x="30" y="54" fontSize="28" textAnchor="middle">
          {symbol}
        </text>
        <g transform="rotate(180 30 42)">
          <text x="5" y="15" fontSize="13">
            {index}
          </text>
          <text x="5" y="27" fontSize="11">
            {symbol}
          </text>
          <text x="5" y="37" fontSize="8">
            {suitLetter}
          </text>
        </g>
      </g>
    </svg>
  );
}
