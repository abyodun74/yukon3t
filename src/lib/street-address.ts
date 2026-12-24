// Finds English-style street addresses typed as plain text (chat message bodies) so linkifyText can turn
// them into a Google Maps link. Pure and client-safe. Deliberately conservative: a missed address costs nothing (the
// sender can share a Maps link), a wrongly linked sentence is noise, so only one shape is recognised:
//
//   house number, [direction], 1-3 Capitalised name words, a street-type word, [direction] [unit]
//   then, only when comma-separated AND ending in a ZIP/postal code, a city (+ state/province), [country]
//
// "5 miles", "10 Downing" (no street type), "$5 Way", "10:30 Main St", "555-1234 Main St", times, prices and phone
// numbers never match; neither does an all-lowercase "123 main st" (a "4 minute drive" must not be an address).

const S = "[ \\t]+";
const S0 = "[ \\t]*";
const WORD_END = "(?![\\p{L}\\p{N}])";

/** Case-insensitive literal without the `i` flag (the name words must start with a capital, so the flag can't be global). */
function ci(word: string): string {
  return [...word].map((c) => (/[a-z]/i.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : c)).join("");
}
const anyOf = (words: string[]) => `(?:${words.map(ci).join("|")})`;

const NUM = `\\d{1,6}[A-Za-z]?${WORD_END}`;
const STOP_FIRST_WORD = `(?!${anyOf([
  "minutes",
  "minute",
  "mins",
  "min",
  "miles",
  "mile",
  "hours",
  "hour",
  "hrs",
  "hr",
  "days",
  "day",
  "weeks",
  "week",
  "months",
  "month",
  "years",
  "year",
  "star",
  "stars",
  "times",
  "time",
  "steps",
  "step",
  "door",
  "percent",
  "the",
  "a",
  "an",
  "our",
  "my",
  "your",
  "his",
  "her",
  "their",
  "this",
  "that",
  "of",
  "and",
  "or",
  "reasons",
  "reason",
  "cents",
  "cent",
  "drinks",
  "drink",
  "tickets",
  "ticket",
  "kids",
  "kid",
  "things",
  "thing",
  "ways",
  "tips",
  "tip",
  "rules",
  "rule",
  "questions",
  "question",
  "facts",
  "fact",
  "items",
  "item",
  "guests",
  "guest",
  "people",
  "more",
  "best",
])}${WORD_END})`;
const DIR = `(?:North(?:east|west)?|South(?:east|west)?|East|West|NE|NW|SE|SW|N|S|E|W)\\.?${WORD_END}`;
const ORDINAL = `\\d{1,3}${anyOf(["st", "nd", "rd", "th"])}`;
const NAME_WORD = `(?:${ORDINAL}|\\p{Lu}[\\p{L}'’\\-]*)`;
const TYPE = `${anyOf([
  "Street",
  "St",
  "Avenue",
  "Ave",
  "Road",
  "Rd",
  "Boulevard",
  "Blvd",
  "Drive",
  "Dr",
  "Lane",
  "Ln",
  "Court",
  "Ct",
  "Way",
  "Place",
  "Pl",
  "Terrace",
  "Ter",
  "Parkway",
  "Pkwy",
  "Highway",
  "Hwy",
  "Circle",
  "Cir",
  "Trail",
  "Trl",
  "Square",
  "Sq",
  "Crescent",
  "Cres",
  "Close",
])}${WORD_END}`;
const UNIT_WORD = anyOf(["Apartment", "Apt", "Suite", "Ste", "Unit", "Floor", "Fl", "Room", "Rm"]);
const UNIT_ID = `(?:\\d[A-Za-z0-9]{0,4}|[A-Z]\\d{0,3})${WORD_END}`;
const UNIT = `(?:,?${S}${UNIT_WORD}\\.?(?:[ \\t]+#?[ \\t]*|[ \\t]*#[ \\t]*)${UNIT_ID}|,?[ \\t]*#[ \\t]?${UNIT_ID})`;
// A period after the street type ("St.") belongs to the address only when more of it follows.
const TYPE_PERIOD = `(?:\\.(?=[ \\t]*[,#]|[ \\t]+${UNIT_WORD}${WORD_END}))?`;
const DIR_SUFFIX = `(?:${S}(?:NE|NW|SE|SW|N|S|E|W)${WORD_END})?`;

const ZIP_US = "\\d{5}(?:-\\d{4})?";
const POSTAL_CA = "[A-Z]\\d[A-Z][ \\t]?\\d[A-Z]\\d";
const POSTAL_UK = "[A-Z]{1,2}\\d[A-Z\\d]?[ \\t]?\\d[A-Z]{2}";
const CITY_WORD = "\\p{Lu}[\\p{L}'’.\\-]*";
const CITY = `${CITY_WORD}(?:${S}${CITY_WORD}){0,2}`;
const REGIONS =
  "AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC|PR|GU|VI|AS|MP|AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT";
const REGION = `(?:${REGIONS})${WORD_END}`;
const COUNTRY = `(?:,${S0}(?:USA|US|Canada|UK|United Kingdom|United States)${WORD_END})?`;
// A city is only taken together with a ZIP/postal code ("Springfield, IL 62701", "London SW1A 2AA"); a city and state
// without one ("12 Oak Ln, Thanks, OK") is not, because that shape is also ordinary prose.
const LOCALITY =
  `(?:,${S0}${CITY}(?:,?${S}${REGION}${S}(?:${ZIP_US}|${POSTAL_CA})` +
  `|,?${S}(?:${ZIP_US}|${POSTAL_CA}|${POSTAL_UK}))${WORD_END}${COUNTRY})`;

const ADDRESS_SOURCE =
  `(?<![\\p{L}\\p{N}_.:/$€£#@%+\\-]|\\d[ \\t])` +
  `${NUM}${S}${STOP_FIRST_WORD}(?:${DIR}${S})?${NAME_WORD}(?:${S}${NAME_WORD}){0,2}${S}${TYPE}` +
  `${TYPE_PERIOD}${DIR_SUFFIX}${UNIT}?${LOCALITY}?`;

/** The one URL pattern and flags every caller uses, so the matcher and linkifyText agree on what a URL is. */
export const URL_FLAGS = "giu";
export const URL_SOURCE = "\\bhttps?:\\/\\/[^\\s<>\"']+";

export type AddressMatch = { start: number; end: number };

/**
 * Street addresses in `text`, in order, never overlapping each other or any http(s) URL (an address-like piece of a
 * URL stays part of the URL). Never throws.
 */
export function findStreetAddresses(text: string): AddressMatch[] {
  if (text.length < 8) return [];
  const urls: AddressMatch[] = [];
  for (const m of text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))) {
    urls.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length });
  }
  const found: AddressMatch[] = [];
  for (const m of text.matchAll(new RegExp(ADDRESS_SOURCE, "gu"))) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (urls.some((u) => start < u.end && end > u.start)) continue;
    found.push({ start, end });
  }
  return found;
}

/** The Google Maps search link for an address; on Android it opens the Maps app. */
export function mapsUrlForAddress(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}
