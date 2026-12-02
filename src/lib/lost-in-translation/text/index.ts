import type { LitLocaleText } from "@/lib/lost-in-translation/concepts";
import type { Locale } from "@/lib/i18n/locales";
import { litAr } from "@/lib/lost-in-translation/text/ar";
import { litDe } from "@/lib/lost-in-translation/text/de";
import { litEn } from "@/lib/lost-in-translation/text/en";
import { litEs } from "@/lib/lost-in-translation/text/es";
import { litFr } from "@/lib/lost-in-translation/text/fr";
import { litHi } from "@/lib/lost-in-translation/text/hi";
import { litIt } from "@/lib/lost-in-translation/text/it";
import { litPt } from "@/lib/lost-in-translation/text/pt";
import { litSw } from "@/lib/lost-in-translation/text/sw";

// SERVER-ONLY: every concept's accepted answers and both clue facets, in every language. Kept out of src/lib/i18n on
// purpose: the dictionaries' areas are handed to client components whole, and a player must only ever get their own
// facet, never the other one or an answer.
export const LIT_TEXT: Record<Locale, LitLocaleText> = {
  en: litEn,
  es: litEs,
  fr: litFr,
  pt: litPt,
  ar: litAr,
  de: litDe,
  it: litIt,
  hi: litHi,
  sw: litSw,
};
