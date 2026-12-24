// Finds street addresses typed as plain text (chat message bodies) so linkifyText can turn them into a Google Maps
// link. Pure and client-safe. Deliberately conservative: a missed address costs nothing (the sender can share a Maps
// link), a wrongly linked sentence is noise. A match never crosses a line break and never overlaps an http(s) URL.
// Recognised shapes (each its own pattern; overlapping candidates keep the earliest, then the longest):
//
//   1. English number-first: house number, [direction], 1-3 name words, a street type, [direction] [unit].
//      - Capitalised name words work with every type ("123 Main St", "5 Oak Way"). Queens-style numbers ("12-34 Main St",
//        "123-45 Roosevelt Ave") need a 2-3 digit part, a hyphen and a 25-99 part, and are never taken after words like
//        Tel/ages/pages/score/open/from, so "9-5", "5-12", "3-2", "21-14", "12-345" and phone numbers don't match.
//      - Lowercase (or mixed) name words need a number of 1-5 digits, no stop word (quantities, units, "lane", "way",
//        "bike", "little", pets, function words, ...) and EITHER a full-word type (street, avenue, road, boulevard,
//        parkway, highway, lane) followed by the end, punctuation or a small word like "in"/"is" ("123 main street"),
//        OR an abbreviation (st, ave, rd, blvd, ln, pkwy, hwy) that is followed by a unit or a ZIP/postal locality
//        ("123 main st, apt 4", "123 main st, Springfield, IL 62701"). A bare "123 main st" is not linked.
//      - An ambiguous type (way, place, court, drive, circle, ...) with lowercase words needs a comma + locality.
//      - A city/state is taken only together with a ZIP/postal code ("Springfield, IL 62701", "London SW1A 2AA").
//   2. PO boxes: "PO Box 123", "P.O. Box 4567", "Post Office Box 9", optional ", City, ST 12345".
//   3. Street-name-first: German/Dutch compounds ("Hauptstraße 5", "Kerkstraat 10", "Marienplatz 1"), "Berliner Allee 7",
//      Spanish/Italian/Portuguese with a Capitalised type word, then name, then number ("Calle Mayor 12", "C/ Mayor 3",
//      "Via Roma 10", "Rua Augusta 100"). The number must come straight after the name, be 1-3 digits and must not look
//      like a time or decimal, nor be followed by a unit, a month ("Calle Mayor 12 de mayo") or a people/time word. The
//      first name word may not be a service/brand ("Via Venmo", "Plaza Hotel"). An opening quote before the address is
//      allowed ("'Hauptstraße 5'"), the quote itself is not part of the match.
//   4. French number-first: lowercase type ("12 rue de la Paix", "7 chemin des Vignes", "12 rue Lafayette") or a
//      Capitalised type only with a de/du/des/d'/l' connector ("5 Rue de la Paix"); place, route, cours, passage and
//      square always need the connector. The name ends at a word end, never before a letter-joined apostrophe/hyphen
//      ("Paix's"), and must not be followed by a Capitalised word or number ("12 rue Lafayette Merci" is not linked).
//      Abbreviations (St., Ste., Dr., ...) and en dashes inside names are kept whole.
//   Street-name-first and French shapes may end with ", 75002 Paris" / ", 10115 Berlin" / "1012 AB Amsterdam": a 4-5 digit
//   code needs a comma before it (Dutch "1012 AB" does not), and the city is one Capitalised word that is not a month,
//   "Euro", "Uhr", etc.
//
// Not supported: Arabic, Hindi and Swahili address layouts (the formats vary too much to match safely; speakers of those
// languages usually type English/Latin-style addresses, covered above, or share a Maps link). Decomposed (NFD) text is
// not normalised, because that would shift the offsets linkifyText slices with; combining marks are only tolerated inside
// word characters, so NFD street names usually still match but this is not guaranteed.
// "5 miles", "10 Downing" (no street type), "$5 Way", "10:30 Main St", phone numbers ("555-1234 Main St",
// "555-123-4567"), dates, times and prices never match.

const S = "[ \\t]+";
const S0 = "[ \\t]*";
const WORD_END = "(?![\\p{L}\\p{N}\\p{M}])";

/** Case-insensitive literal without the `i` flag (the name words must start with a capital, so the flag can't be global). */
function ci(word: string): string {
  return [...word].map((c) => (/[a-z]/i.test(c) ? `[${c.toUpperCase()}${c.toLowerCase()}]` : c)).join("");
}
const anyOf = (words: string[]) => `(?:${words.map(ci).join("|")})`;

const NUM = `\\d{1,6}[A-Za-z]?${WORD_END}`;
const NUM_LOWERCASE = `\\d{1,5}[A-Za-z]?${WORD_END}`;
// A bare 1900-2099 is far more likely a year than a house number: it only counts together with a ZIP/postal locality.
const YEAR_LIKE = "(?:19|20)\\d{2}(?!\\d)";
const NUM_NOT_YEAR = `(?!${YEAR_LIKE})${NUM}`;
const NUM_LOWERCASE_NOT_YEAR = `(?!${YEAR_LIKE})${NUM_LOWERCASE}`;
// Queens style only: 2-3 digits, hyphen, then a 2-digit part of 25-99 (12-34, 123-45). Hour ranges (9-5, 10-12), ages,
// scores (3-2, 21-14), 3-digit second parts (12-345) and phone shapes (555-1234, 555-123) fail the shape; the words
// before it (Tel, ages, pages, score, open, from, ...) are a second guard. Real Queens numbers whose second part is
// below 25 (e.g. 31-10) are deliberately missed.
const NUM_HYPHEN =
  `(?<!\\b${anyOf(["tel", "phone", "fax", "age", "ages", "page", "pages", "pp", "pg", "score", "scores", "open", "from", "at", "between", "won", "lost", "vs", "room", "rooms", "mon", "tue", "wed", "thu", "fri", "sat", "sun"])}[ \\t]+)` +
  `\\d{2,3}-(?:2[5-9]|[3-9]\\d)${WORD_END}`;
const FIRST_STOP_WORDS = [
  "minutes", "minute", "mins", "min", "miles", "mile", "hours", "hour", "hrs", "hr", "days", "day", "weeks", "week",
  "months", "month", "years", "year", "star", "stars", "times", "time", "steps", "step", "door", "percent", "the", "a",
  "an", "our", "my", "your", "his", "her", "their", "this", "that", "of", "and", "or", "reasons", "reason", "cents",
  "cent", "drinks", "drink", "tickets", "ticket", "kids", "kid", "things", "thing", "ways", "tips", "tip", "rules",
  "rule", "questions", "question", "facts", "fact", "items", "item", "guests", "guest", "people", "more", "best",
  "km", "kms", "kilometers", "kilometres", "kilometer", "kilometre", "kg", "lbs", "lb", "oz", "cm", "mm", "ft", "feet",
  "mph", "kph", "pm", "am", "points", "point", "pts", "dollars", "dollar", "bucks", "euros", "euro", "pounds", "calls",
  "texts", "messages", "emails", "views", "likes", "seconds", "second", "secs", "sec", "blocks", "block", "cars", "car",
  "rooms", "room", "bedrooms", "bedroom", "beds", "bed", "floors", "floor",
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november",
  "december", "jan", "feb", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec",
];
const STOP_FIRST_WORD = `(?!${anyOf(FIRST_STOP_WORDS)}${WORD_END})`;
// Words a LOWERCASE name word may never be (function words, quantities, common adjectives and nouns); capitalised words
// are not tested against this list.
const LC_STOP_WORDS = [
  ...FIRST_STOP_WORDS,
  "on", "in", "at", "to", "is", "are", "was", "were", "be", "been", "for", "with", "from", "by", "near", "up", "down",
  "over", "off", "out", "its", "these", "those", "i", "you", "he", "she", "we", "they", "it", "me", "us", "them", "not",
  "no", "so", "but", "if", "then", "than", "as", "into", "onto", "along", "across", "around", "through", "toward",
  "towards", "about", "after", "before", "just", "only", "also", "very", "most", "some", "any", "all", "each", "every",
  "other", "another", "same", "such", "much", "many", "few", "less", "great", "good", "nice", "long", "big", "small",
  "short", "bad", "cool", "fun", "quick", "last", "next", "left", "right", "straight", "ahead", "away", "back", "home",
  "here", "there", "where", "when", "what", "which", "who", "how", "why", "can", "could", "will", "would", "should",
  "do", "does", "did", "have", "has", "had", "get", "got", "go", "going", "come", "take", "took", "let", "lets",
  "lane", "lanes", "way", "bike", "bus", "express", "speed", "story", "stories", "cute", "little", "shops", "shop", "dogs",
  "dog", "cats", "cat", "birds", "bird", "horses", "cows", "pigs", "trees", "tree", "houses", "house", "homes", "apples",
  "lots", "lot", "couple", "several", "dozen", "hundred", "thousand", "double", "single", "triple", "one", "two",
  "three", "four", "five", "six", "seven", "eight", "nine", "ten", "twelve", "half", "quarter", "whole", "extra", "dead",
  "end", "toll", "dirt", "country", "side", "pedestrian", "traffic", "red", "blue", "green", "black", "white", "yellow",
  "de", "la", "le", "les", "des", "du", "el", "los", "las", "un", "una", "une", "en", "et", "y", "o", "con", "sin",
  "por", "para", "der", "die", "das", "und", "im", "zu", "mit", "di", "da", "il", "lo", "per", "e", "um", "uma", "os",
  "com", "na", "que", "qui", "se",
];
const LC_STOP = `(?!${anyOf(LC_STOP_WORDS)}${WORD_END})`;
// A lowercase-involving address must be followed by the end, punctuation, or one of these small words.
const FOLLOW_OK = anyOf([
  "and", "or", "is", "was", "are", "were", "in", "on", "at", "near", "by", "from", "to", "for", "with", "then", "but",
  "so", "if", "when", "please", "pls", "plz", "thanks", "thank", "ok", "okay", "today", "tonight", "tomorrow",
  "tmrw", "yesterday", "now", "asap", "around", "after", "before", "between", "next", "opposite", "behind", "across",
  "just", "i", "we", "you", "it", "the", "a", "an", "my", "our", "her", "his", "their", "there", "here", "see",
  "call", "text", "come", "meet", "which", "that", "where", "tho", "though", "not", "no", "yes", "yeah",
]);
const DIR = `(?:North(?:east|west)?|South(?:east|west)?|East|West|NE|NW|SE|SW|N|S|E|W)\\.?${WORD_END}`;
const ORDINAL = `\\d{1,3}${anyOf(["st", "nd", "rd", "th"])}`;
const CAP_WORD = "\\p{Lu}[\\p{L}\\p{M}'’\\-]*";
const NAME_WORD = `(?:${ORDINAL}|${CAP_WORD})`;
const ANY_NAME_WORD = `(?:${ORDINAL}|${CAP_WORD}|${LC_STOP}\\p{Ll}[\\p{L}\\p{M}'’\\-]*)`;
const TYPE_FULL_WORDS = ["Street", "Avenue", "Road", "Boulevard", "Parkway", "Highway", "Lane"];
const TYPE_ABBREVIATIONS = ["St", "Ave", "Rd", "Blvd", "Ln", "Pkwy", "Hwy"];
const TYPE_AMBIGUOUS_WORDS = [
  "Drive", "Dr", "Court", "Ct", "Way", "Place", "Pl", "Terrace", "Ter", "Circle", "Cir", "Trail", "Trl", "Square", "Sq",
  "Crescent", "Cres", "Close",
];
const TYPE_ALL = `${anyOf([...TYPE_FULL_WORDS, ...TYPE_ABBREVIATIONS, ...TYPE_AMBIGUOUS_WORDS])}${WORD_END}`;
const TYPE_FULL = `${anyOf(TYPE_FULL_WORDS)}${WORD_END}`;
const TYPE_ABBREVIATION = `${anyOf(TYPE_ABBREVIATIONS)}${WORD_END}`;
const TYPE_AMBIGUOUS = `${anyOf(TYPE_AMBIGUOUS_WORDS)}${WORD_END}`;
const UNIT_WORD = anyOf(["Apartment", "Apt", "Suite", "Ste", "Unit", "Floor", "Fl", "Room", "Rm"]);
const UNIT_ID = `(?:\\d[A-Za-z0-9]{0,4}|[A-Z]\\d{0,3})${WORD_END}`;
const UNIT = `(?:,?${S}${UNIT_WORD}\\.?(?:[ \\t]+#?[ \\t]*|[ \\t]*#[ \\t]*)${UNIT_ID}|,?[ \\t]*#[ \\t]?${UNIT_ID})`;
// A period after the street type ("St.") belongs to the address only when more of it follows.
const TYPE_PERIOD = `(?:\\.(?=[ \\t]*[,#]|[ \\t]+${UNIT_WORD}${WORD_END}))?`;
const DIR_SUFFIX = `(?:${S}(?:NE|NW|SE|SW|N|S|E|W)${WORD_END})?`;

const ZIP_US = "\\d{5}(?:-\\d{4})?";
const POSTAL_CA = "[A-Z]\\d[A-Z][ \\t]?\\d[A-Z]\\d";
const POSTAL_UK = "[A-Z]{1,2}\\d[A-Z\\d]?[ \\t]?\\d[A-Z]{2}";
const CITY_WORD = "\\p{Lu}[\\p{L}\\p{M}'’.\\-]*";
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

const LEAD = "(?<![\\p{L}\\p{N}\\p{M}_.:/$€£#@%+\\-]|\\d[ \\t])";
// Street-name-first words can contain apostrophes, so an apostrophe before them blocks a start (keeps scans linear),
// except an OPENING quote (start of text, space or an opening bracket/quote before it): "'Hauptstraße 5'".
const LEAD_WORD =
  "(?<![\\p{L}\\p{N}\\p{M}_.:/$€£#@%+\\-–]|\\d[ \\t]|(?<!^|[\\s(\\[{\"“‘])['’])";

// Words that put a number in front of a title-cased phrase ("Chapter 4 Last Road", "Room 5 Oak Street").
const LEAD_IN_GUARD =
  `(?<!\\b(?:${anyOf(["chapter", "game", "level", "version", "order", "room", "year", "item", "page", "dial", "call", "no", "ch"])}\\.?|` +
  `${ci("born")}[ \\t]+${ci("in")})[ \\t]+)`;
const capitalisedBody = (num: string, locality: string) =>
  `${num}${S}${STOP_FIRST_WORD}(?:${DIR}${S})?${NAME_WORD}(?:${S}${NAME_WORD}){0,2}${S}${TYPE_ALL}` +
  `${TYPE_PERIOD}${DIR_SUFFIX}${UNIT}?${locality}`;
const ENGLISH_CAPITALISED =
  `(?:${capitalisedBody(`(?:${NUM_NOT_YEAR}|${NUM_HYPHEN})`, `${LOCALITY}?`)}|${capitalisedBody(NUM, LOCALITY)})`;
const FOLLOW = `(?=[ \\t]*$|[ \\t]*[\\r\\n]|[ \\t]*[,.;:!?)\\]"'’”]|[ \\t]+${FOLLOW_OK}${WORD_END})`;
const lowercaseName = (num: string) =>
  `${num}${S}${STOP_FIRST_WORD}(?:${DIR}${S})?${ANY_NAME_WORD}(?:${S}${ANY_NAME_WORD}){0,2}${S}`;
const LOWERCASE_NAME = lowercaseName(NUM_LOWERCASE_NOT_YEAR);
const ENGLISH_LOWERCASE_FULL_TYPE =
  `${LOWERCASE_NAME}${TYPE_FULL}${TYPE_PERIOD}${DIR_SUFFIX}${UNIT}?${LOCALITY}?${FOLLOW}`;
const ENGLISH_LOWERCASE_ABBREVIATION =
  `${LOWERCASE_NAME}${TYPE_ABBREVIATION}${TYPE_PERIOD}${DIR_SUFFIX}(?:${UNIT}${LOCALITY}?|${LOCALITY})${FOLLOW}`;
const ENGLISH_AMBIGUOUS_WITH_LOCALITY =
  `${lowercaseName(NUM_LOWERCASE)}${TYPE_AMBIGUOUS}${TYPE_PERIOD}${DIR_SUFFIX}${UNIT}?${LOCALITY}`;
const ENGLISH =
  `${LEAD}${LEAD_IN_GUARD}(?:${ENGLISH_CAPITALISED}|${ENGLISH_LOWERCASE_FULL_TYPE}|${ENGLISH_LOWERCASE_ABBREVIATION}|${ENGLISH_AMBIGUOUS_WITH_LOCALITY})`;

const PO_BOX_WORDS = `(?:${ci("P")}\\.?[ \\t]?${ci("O")}\\.?|${ci("Post")}${S}${ci("Office")})`;
const PO_BOX = `${LEAD}${PO_BOX_WORDS}${S}${ci("Box")}${S}#?${S0}\\d{1,6}${WORD_END}(?:${LOCALITY})?`;

const MONTHS = [
  "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december",
  "enero", "febrero", "marzo", "mayo", "junio", "julio", "agosto", "septiembre", "setiembre", "octubre", "noviembre", "diciembre",
  "janvier", "février", "fevrier", "mars", "avril", "mai", "juin", "juillet", "août", "aout", "septembre", "octobre", "novembre", "décembre", "decembre",
  "januar", "jänner", "februar", "märz", "maerz", "juni", "juli", "oktober", "dezember",
  "gennaio", "febbraio", "aprile", "maggio", "giugno", "luglio", "settembre", "dicembre",
  "janeiro", "fevereiro", "março", "marco", "maio", "junho", "julho", "setembro", "outubro", "dezembro",
];
const FOLLOW_UNITS = [
  "stars", "star", "people", "pm", "am", "km", "kg", "kilometer", "kilometers", "kilometre", "kilometres", "kilometros",
  "kilómetros", "minutes", "minute", "mins", "min", "hours", "hour", "hrs", "days", "miles", "euros", "euro", "dollars",
  "times", "veces", "vez", "vezes", "volte", "volta", "fois", "mal", "uhr", "horas", "hora", "ore", "heures", "stunde",
  "stunden", "minuten", "minutos", "minuti", "personas", "pessoas", "persone", "personnes", "jours", "giorni", "dias",
  "días", "noches", "años", "anni", "ans", "jahre", "anos", "metros", "metri", "meter", "usd", "eur", "x", "kinder",
  "personen", "mensen", "minuut", "uur", "keer", "tage", "tag", "hijos", "amigos", "reais", "real", "amici",
];
const POSTAL_CITY_BLOCK = anyOf([...MONTHS, "euro", "euros", "uhr", "minuten", "personen", "stunden", "tage", "mal", "jahre", "dollar", "km"]);
// A 4-5 digit code needs a comma before it (Dutch "1012 AB" does not); the city is one Capitalised word, never a month/unit.
const POSTAL_TAIL =
  `(?:(?:,?${S}\\d{4}[ \\t]?[A-Z]{2}|,${S0}\\d{4,5})${S}(?!${POSTAL_CITY_BLOCK}${WORD_END})\\p{Lu}[\\p{L}\\p{M}'’\\-]*${WORD_END})`;
const UNIT_FOLLOW = `(?:(?:de|di|of|del|do|da)${S}|d['’])?(?:${anyOf(FOLLOW_UNITS)}|${anyOf(MONTHS)})`;
// 1-3 digits (a 4-digit number is a year), optional letter, optional range; not a time/decimal/percentage/price, not before a unit or month.
const STREET_NUM =
  "\\d{1,3}[a-z]?(?:-\\d{1,3}[a-z]?)?(?![\\p{L}\\p{N}\\p{M}])(?![:/]\\d)(?![.,]\\d)(?![ \\t]*[%€$£°])" +
  `(?![ \\t]+${UNIT_FOLLOW}${WORD_END})`;

const DE_SUFFIX =
  `(?:${ci("stra")}(?:[ßẞ][eE]|${ci("sse")}|${ci("at")})|${ci("str")}\\.?|${ci("weg")}|${ci("allee")}|${ci("platz")}|` +
  `${ci("plein")}|${ci("gasse")}|${ci("laan")}|${ci("gracht")}|${ci("singel")}|${ci("kade")}|${ci("steeg")}|` +
  `${ci("ufer")}|${ci("chaussee")})`;
const DE_NOT_STREET =
  `(?!${anyOf(["Park", "Spiel", "Sitz", "Stell", "Arbeits", "Lager", "Camping", "Zelt", "Sport", "Liege", "Heim", "Rück", "Hin", "Um", "Irr", "Fuß", "Rad", "Wander"])}` +
  `(?:${ci("platz")}|${ci("weg")})${S})`;
const DE_COMPOUND = `${LEAD_WORD}${DE_NOT_STREET}\\p{Lu}[\\p{L}\\p{M}'’\\-]{2,}${DE_SUFFIX}${S}${STREET_NUM}${POSTAL_TAIL}?`;
const DE_ARTICLES = anyOf([
  "Der", "Die", "Das", "Dem", "Den", "Des", "Ein", "Eine", "Einer", "Mein", "Meine", "Dein", "Unser", "Unsere", "Diese",
  "Dieser", "Jede", "Jeder", "Zum", "Zur", "De", "Het", "Een", "Deze", "Onze", "Mijn", "Jouw", "The", "Our", "My",
]);
const DE_TWO_WORD =
  `${LEAD_WORD}(?!${DE_ARTICLES}${WORD_END})\\p{Lu}[\\p{L}\\p{M}'’\\-]+${S}` +
  `(?:${ci("allee")}|${ci("stra")}(?:[ßẞ][eE]|${ci("sse")}|${ci("at")})|${ci("gasse")}|${ci("ufer")}|${ci("damm")}|${ci("chaussee")}|${ci("laan")}|${ci("plein")})` +
  `${S}${STREET_NUM}${POSTAL_TAIL}?`;

const SF_CONN_WORDS = ["del", "de", "da", "do", "das", "dos", "dei", "delle", "della", "dello", "degli", "di", "los", "las", "la", "el", "il", "lo"];
const SF_CONN = `(?:(?:${SF_CONN_WORDS.join("|")})${S}|(?:dell|d|l)['’])+`;
const SF_CAP = "\\p{Lu}[\\p{L}\\p{M}'’\\-–]*";
const SF_NAME = `(?:${SF_CONN})?${SF_CAP}(?:${S}(?:${SF_CONN})?${SF_CAP}){0,3}`;
// Services and venues that follow "Via"/"Plaza" in ordinary prose ("sent via Venmo", "Plaza Hotel").
const SF_NOT_NAME = `(?!${anyOf(["Venmo", "Email", "E-mail", "Zelle", "PayPal", "WhatsApp", "Telegram", "Instagram", "Facebook", "Messenger", "Snapchat", "TikTok", "Twitter", "Text", "Phone", "Cash", "Apple", "Google", "Zoom", "Skype", "Gmail", "Mail", "Link", "Hotel", "Hotels", "Mall", "Center", "Centre", "Rail", "Web"])}${WORD_END})`;
const SF_TYPE =
  `(?:(?:Calle|Avenida|Avda|Av|Paseo|Plaza|Camino|Carretera|Traves[ií]a|Glorieta|Via|Viale|Piazza|Piazzale|Corso|Vicolo|Strada|Rua|Travessa|Pra[cç]a|Estrada|Beco)\\.?${S}|C/${S0})`;
const STREET_FIRST = `${LEAD_WORD}${SF_TYPE}${SF_NOT_NAME}${SF_NAME}(?:,${S0}|${S})${STREET_NUM}${POSTAL_TAIL}?`;

const FR_NUM = `\\d{1,4}(?:${S0}(?:${ci("bis")}|${ci("ter")}))?${WORD_END},?`;
const FR_CONN = `(?:(?:de|du|des|aux|au|la|le|les)${S}|[ld]['’])+`;
const FR_ABBREVIATION = "(?:St|Ste|Dr|Pr|Gal|Gén|Mal|Cdt|Col)";
// A joiner (apostrophe, hyphen, en dash) must be followed by a letter, and "'s" is never part of a name.
const FR_CAP = "\\p{Lu}[\\p{L}\\p{M}]+(?:['’\\-–](?!s(?![\\p{L}\\p{M}]))[\\p{L}\\p{M}]+)*";
const FR_TITLE = `(?:${["Saint", "Sainte", "Général", "Maréchal", "Docteur", "Président", "Capitaine", "Colonel", "Abbé", "Jean", "Jules", "Victor", "Pierre", "Marie", "Charles", "Louis", "Paul", "Georges", "Henri", "Émile", "Léon", "Alexandre", "Anatole", "François", "Faubourg"].join("|")})`;
const FR_UNIT = `(?:${FR_ABBREVIATION}\\.${S}${FR_CAP}|(?!${FR_ABBREVIATION}\\.)(?:${FR_TITLE}${S})?${FR_CAP})`;
const FR_NAME_FREE = `(?:${FR_CONN})?${FR_UNIT}(?:${S}${FR_CONN}${FR_UNIT}){0,2}`;
const FR_NAME_CONN = `${FR_CONN}${FR_UNIT}(?:${S}${FR_CONN}${FR_UNIT}){0,2}`;
// The name must really end: no letter/number/mark, no letter-joined apostrophe/hyphen, no Capitalised word or number after it.
const FR_END = `(?![\\p{L}\\p{N}\\p{M}])(?!['’\\-–][\\p{L}\\p{M}\\p{N}])(?![ \\t]+[\\p{Lu}\\p{N}])`;
const FR_TYPE_FREE_LOWERCASE = "(?:rue|avenue|boulevard|chemin|impasse|allée|allee|quai|ruelle|faubourg)";
const FR_TYPE_ANY = anyOf(["rue", "avenue", "boulevard", "chemin", "impasse", "allée", "allee", "quai", "ruelle", "faubourg", "place", "route", "cours", "passage", "square"]);
// French also takes a 5-digit postcode with no comma ("75002 Paris", or just "75002"); exactly 5 digits.
const FR_TAIL =
  `(?:${POSTAL_TAIL}|(?:,${S0}|${S})\\d{5}${WORD_END}(?:${S}(?!${POSTAL_CITY_BLOCK}${WORD_END})\\p{Lu}[\\p{L}\\p{M}'’\\-]*${WORD_END})?)`;
const FRENCH_FREE = `${LEAD}${FR_NUM}${S}${FR_TYPE_FREE_LOWERCASE}${WORD_END}${S}${FR_NAME_FREE}${FR_TAIL}?${FR_END}`;
const FRENCH_CONNECTED = `${LEAD}${FR_NUM}${S}${FR_TYPE_ANY}${WORD_END}${S}${FR_NAME_CONN}${FR_TAIL}?${FR_END}`;

const REGEXES = [ENGLISH, PO_BOX, DE_COMPOUND, DE_TWO_WORD, STREET_FIRST, FRENCH_FREE, FRENCH_CONNECTED].map(
  (source) => new RegExp(source, "gu"),
);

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
  const candidates: AddressMatch[] = [];
  for (const regex of REGEXES) {
    for (const m of text.matchAll(regex)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (end > start && !urls.some((u) => start < u.end && end > u.start)) candidates.push({ start, end });
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const found: AddressMatch[] = [];
  let prevEnd = 0;
  for (const c of candidates) {
    if (c.start < prevEnd) continue;
    found.push(c);
    prevEnd = c.end;
  }
  return found;
}

/** The Google Maps search link for an address; on Android it opens the Maps app. */
export function mapsUrlForAddress(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}
