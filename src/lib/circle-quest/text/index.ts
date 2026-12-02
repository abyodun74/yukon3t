import type { LedgerLine, LedgerText } from "@/lib/circle-quest/lighthouse-ledger";
import type { Locale } from "@/lib/i18n/locales";
import { format } from "@/lib/i18n/locales";
import { ledgerAr } from "@/lib/circle-quest/text/ar";
import { ledgerDe } from "@/lib/circle-quest/text/de";
import { ledgerEn } from "@/lib/circle-quest/text/en";
import { ledgerEs } from "@/lib/circle-quest/text/es";
import { ledgerFr } from "@/lib/circle-quest/text/fr";
import { ledgerHi } from "@/lib/circle-quest/text/hi";
import { ledgerIt } from "@/lib/circle-quest/text/it";
import { ledgerPt } from "@/lib/circle-quest/text/pt";
import { ledgerSw } from "@/lib/circle-quest/text/sw";

// SERVER-ONLY: the Lighthouse Ledger's wording in every language. Kept out of src/lib/i18n on purpose: the
// dictionaries' areas are handed to client components whole, and a shard must reach only the member who holds it.

export const LEDGER_TEXT: Record<Locale, LedgerText> = {
  en: ledgerEn,
  es: ledgerEs,
  fr: ledgerFr,
  pt: ledgerPt,
  ar: ledgerAr,
  de: ledgerDe,
  it: ledgerIt,
  hi: ledgerHi,
  sw: ledgerSw,
};

// Left-to-right isolates around codes and numbers, so "F D Q J H" or "B2" keep their order inside right-to-left text.
const LRI = "\u2066";
const PDI = "\u2069";

/** One shard line in `text`'s language: its wording with the line's values filled in. */
export function renderLedgerLine(text: LedgerText, line: LedgerLine): string {
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(line.values ?? {})) {
    values[name] = typeof value === "object" ? text.vocab[value.vocab] : `${LRI}${value}${PDI}`;
  }
  return format(text.lines[line.line], values);
}
