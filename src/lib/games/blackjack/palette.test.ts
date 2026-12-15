import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/post-backgrounds";
import { BJ_COLORS, BJ_DEAL_MS, suitInk } from "@/lib/games/blackjack/palette";
import { SUIT_SYMBOL, SUITS } from "@/lib/games/blackjack/cards";

// Blackjack's colours (Phase 10): 4.5:1 for every ink on its face (card corners, the table text, the Beginner hint),
// 3:1 for the face-down pattern; suits are told apart by symbol and letter as well as colour; the card tween is the
// palette's duration and is off under reduced motion, without filters or container units.

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

describe("Blackjack colours", () => {
  it("are hex only", () => {
    for (const c of Object.values(BJ_COLORS)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("reach 4.5:1 for text and 3:1 for the card back's pattern and a card on the table", () => {
    for (const suit of SUITS) expect(contrastRatio(rgb(suitInk(suit)), rgb(BJ_COLORS.face))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgb(BJ_COLORS.tableInk), rgb(BJ_COLORS.table))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgb(BJ_COLORS.hintInk), rgb(BJ_COLORS.hint))).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(rgb(BJ_COLORS.backPattern), rgb(BJ_COLORS.back))).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(rgb(BJ_COLORS.face), rgb(BJ_COLORS.table))).toBeGreaterThanOrEqual(3);
  });

  it("gives every suit its own symbol and a letter on the card face", () => {
    expect(new Set(Object.values(SUIT_SYMBOL)).size).toBe(4);
    const card = readFileSync(path.join(process.cwd(), "src/components/games/blackjack-card.tsx"), "utf8");
    expect(card).toMatch(/SUIT_SYMBOL\[/);
    expect(card.match(/{suitLetter}/g)).toHaveLength(2);
    expect(card.match(/{symbol}/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("slides cards in for the palette's time, off under reduced motion, without filters or container units", () => {
    const css = readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8");
    const section = css.slice(css.indexOf("/* Games hub: Blackjack"), css.indexOf("/* Games hub: Bowling"));
    expect(section).toContain(`animation: bj-card-in ${BJ_DEAL_MS}ms`);
    expect(section).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.bj-card-in \{\s*animation: none;/);
    expect(section).not.toMatch(/\d(cqh|cqw|cqi|cqb|cqmin|cqmax)\b/);
    expect(section).not.toMatch(/\bfilter\s*:/);
  });
});
