import { describe, expect, it } from "vitest";
import { URL_FLAGS, URL_SOURCE, findStreetAddresses, mapsUrlForAddress } from "./street-address";

function found(text: string): string[] {
  return findStreetAddresses(text).map((m) => text.slice(m.start, m.end));
}

describe("findStreetAddresses: matches", () => {
  const cases: Array<[string, string]> = [
    ["123 Main Street", "123 Main Street"],
    ["Meet me at 123 Main St.", "123 Main St"],
    ["it is 1600 Pennsylvania Ave NW, Washington, DC 20500 ok", "1600 Pennsylvania Ave NW, Washington, DC 20500"],
    ["350 5th Ave, New York, NY 10118", "350 5th Ave, New York, NY 10118"],
    ["221 N Michigan Blvd", "221 N Michigan Blvd"],
    ["45 West Oak Road Apt 4B", "45 West Oak Road Apt 4B"],
    ["45 Oak Rd #12, Springfield, IL 62701", "45 Oak Rd #12, Springfield, IL 62701"],
    ["10 Downing Street, London SW1A 2AA", "10 Downing Street, London SW1A 2AA"],
    ["100 Queen St W, Toronto, ON M5H 2N2", "100 Queen St W, Toronto, ON M5H 2N2"],
    ["12 Elm Close", "12 Elm Close"],
    ["9 Rue Court", "9 Rue Court"],
    ["77 Sunset Pkwy, Suite 200, Austin, TX 78701, USA", "77 Sunset Pkwy, Suite 200, Austin, TX 78701, USA"],
    ["see 5 Oak Trail", "5 Oak Trail"],
    ["address: 8 Harbour Crescent, Leeds LS1 4AP.", "8 Harbour Crescent, Leeds LS1 4AP"],
    // lowercase names with unambiguous types
    ["123 main st, apt 4", "123 main st, apt 4"],
    ["123 main st, Springfield, IL 62701", "123 main st, Springfield, IL 62701"],
    ["123 main street", "123 main street"],
    ["meet at 123 main street.", "123 main street"],
    ["45 oak ave apt 3", "45 oak ave apt 3"],
    ["I live at 12 elm road, near the park", "12 elm road"],
    ["12 elm rd #5 please", "12 elm rd #5"],
    ["it is 9 pine lane in springfield", "9 pine lane"],
    ["77 sunset boulevard tonight", "77 sunset boulevard"],
    ["5 old mill highway", "5 old mill highway"],
    ["10 main way, Springfield, IL 62701", "10 main way, Springfield, IL 62701"],
    ["7 oak court, Springfield, IL 62701", "7 oak court, Springfield, IL 62701"],
    // Queens-style hyphenated numbers
    ["12-34 Main St", "12-34 Main St"],
    ["123-45 Roosevelt Ave", "123-45 Roosevelt Ave"],
    ["12-34 Queens Hwy", "12-34 Queens Hwy"],
    // PO boxes
    ["PO Box 123", "PO Box 123"],
    ["write to P.O. Box 4567.", "P.O. Box 4567"],
    ["Post Office Box 9", "Post Office Box 9"],
    ["PO Box 77, Springfield, IL 62701", "PO Box 77, Springfield, IL 62701"],
    // German / Dutch
    ["Hauptstraße 5", "Hauptstraße 5"],
    ["Ich wohne in der Hauptstrasse 12a", "Hauptstrasse 12a"],
    ["Kerkstraat 10", "Kerkstraat 10"],
    ["Berliner Allee 7", "Berliner Allee 7"],
    ["Marienplatz 1", "Marienplatz 1"],
    ["Bahnhofsweg 3", "Bahnhofsweg 3"],
    ["Kurt-Schumacher-Straße 8", "Kurt-Schumacher-Straße 8"],
    ["Hauptstraße 5, 10115 Berlin", "Hauptstraße 5, 10115 Berlin"],
    ["Kerkstraat 10, 1012 AB Amsterdam", "Kerkstraat 10, 1012 AB Amsterdam"],
    // Spanish
    ["Calle Mayor 12", "Calle Mayor 12"],
    ["Avenida de la Constitución 5", "Avenida de la Constitución 5"],
    ["Paseo del Prado 20", "Paseo del Prado 20"],
    ["C/ Mayor 3", "C/ Mayor 3"],
    ["Calle Mayor 12, 28013 Madrid", "Calle Mayor 12, 28013 Madrid"],
    // Italian
    ["Via Roma 10", "Via Roma 10"],
    ["Viale Europa 3", "Viale Europa 3"],
    ["Piazza Garibaldi 2", "Piazza Garibaldi 2"],
    ["Corso Italia 44", "Corso Italia 44"],
    ["Via della Libertà, 12", "Via della Libertà, 12"],
    // Portuguese
    ["Rua Augusta 100", "Rua Augusta 100"],
    ["Avenida da Liberdade 20", "Avenida da Liberdade 20"],
    ["Travessa X 4", "Travessa X 4"],
    // French
    ["12 rue de la Paix", "12 rue de la Paix"],
    ["5 avenue des Champs-Élysées", "5 avenue des Champs-Élysées"],
    ["3 boulevard Saint-Germain", "3 boulevard Saint-Germain"],
    ["7 chemin des Vignes", "7 chemin des Vignes"],
    ["2 place de la République", "2 place de la République"],
    ["12 rue de la Paix, 75002 Paris", "12 rue de la Paix, 75002 Paris"],
    ["8 rue d'Alsace", "8 rue d'Alsace"],
    ["12 rue de la Paix 75002 Paris", "12 rue de la Paix 75002 Paris"],
    ["12 rue de la Paix 75002", "12 rue de la Paix 75002"],
    ["12 rue de la Paix, 75002", "12 rue de la Paix, 75002"],
    ["5 Rue de la Paix 75002 Paris", "5 Rue de la Paix 75002 Paris"],
    ["2020 Elm Street, Springfield, IL 62701", "2020 Elm Street, Springfield, IL 62701"],
    ["1600 Pennsylvania Avenue", "1600 Pennsylvania Avenue"],
    ["5 Oak Way", "5 Oak Way"],
    // French boundaries and names
    ["'12 rue de la Paix'", "12 rue de la Paix"],
    ["12 rue de la Paix-", "12 rue de la Paix"],
    ["12 rue Saint–Honoré", "12 rue Saint–Honoré"],
    ["12 rue St. Honoré", "12 rue St. Honoré"],
    ["12 rue du Dr. Schweitzer", "12 rue du Dr. Schweitzer"],
    ["12 rue de la Paíx", "12 rue de la Paíx"],
    ["12 rue Victor Hugo", "12 rue Victor Hugo"],
    ["12 rue Lafayette", "12 rue Lafayette"],
    ["5 Rue de la Paix, Paris", "5 Rue de la Paix"],
    // opening quotes and capital sharp s
    ["'Hauptstraße 5'", "Hauptstraße 5"],
    ["’Via Roma 10’", "Via Roma 10"],
    ["(Calle Mayor 12)", "Calle Mayor 12"],
    ["Hauptstraẞe 5", "Hauptstraẞe 5"],
    ["HAUPTSTRAẞE 5", "HAUPTSTRAẞE 5"],
    // a postal code needs a comma; the city is a plain word
    ["Hauptstraße 5 10115 Berlin", "Hauptstraße 5"],
    ["Hauptstraße 5, 2025 Januar", "Hauptstraße 5"],
    ["Hauptstraße 5, 12345 Euro", "Hauptstraße 5"],
  ];
  it.each(cases)("%s", (text, expected) => {
    expect(found(text)).toEqual([expected]);
  });

  it("finds two addresses in one message", () => {
    expect(found("From 12 Oak Lane to 99 Pine Ave, Boston, MA 02108 please")).toEqual([
      "12 Oak Lane",
      "99 Pine Ave, Boston, MA 02108",
    ]);
  });

  it("does not take a city without a ZIP/postal code, with or without a valid state", () => {
    expect(found("Go to 123 Main St, Then turn left")).toEqual(["123 Main St"]);
    expect(found("Meet at 12 Oak Ln, Thanks, OK")).toEqual(["12 Oak Ln"]);
    expect(found("45 Oak Rd, Springfield, IL")).toEqual(["45 Oak Rd"]);
    expect(found("Meet at 12 Oak Ln, Thanks, OK 73008")).toEqual(["12 Oak Ln, Thanks, OK 73008"]);
  });

  it("only accepts real US/Canadian region codes", () => {
    expect(found("12 Oak Ln, Springfield, ZZ 62701")).toEqual(["12 Oak Ln"]);
  });
});

describe("findStreetAddresses: never matches", () => {
  const cases = [
    "I walked 5 miles",
    "10 Downing",
    "see you at 10:30 Main St",
    "it costs $5 Oak Way",
    "call 555-1234 Main St",
    "a 4 minute drive",
    "a 4 Minute Drive",
    "3 star place",
    "Chapter 3 The Way",
    "5 Way",
    "Main Street",
    "2 Dr",
    "Top 5 Reasons To Visit Our Place",
    "Win 2 Tickets To Abbey Road",
    "I have 3 Kids St",
    "Only 99 Cents Drive",
    "10 Things To Do Way",
    "I paid 5 Big Fancy Corner Cafe Road",
    "in 20 minutes",
    "at 5 pm",
    "+1 555 123 4567",
    "version 2 Release Notes",
    "",
    // lowercase prose
    "10 great place",
    "2 more way",
    "4 minute drive",
    "5 min walk",
    "123 main drive",
    "7 oak court",
    "I took 3 long road trips",
    "we saw 3 scenic road trips last year",
    "I have 2 dogs on the road",
    "there were 2 cars near road",
    "about 3 miles down main road",
    "I need 5 st",
    "2 place settings",
    "123 main st",
    "Chapter 4 Last Road",
    "Game 7 Final Street",
    "Level 3 Boss Road",
    "Version 2 Beta Street",
    "Room 5 Oak Street",
    "Dial 911 Emergency Road",
    "I was born in 1990 Main Street",
    "year 2024 Oak Road",
    "Sunday 10 May Street Fair",
    "I'm 25 Jan Road",
    "10 May Street",
    "in 2023 Main Street",
    "12 rue de la Paix 7500",
    "12 rue de la Paix 750021",
    "12 elm rd",
    "a 2 lane road",
    "a 4 lane highway",
    "a 2 way street",
    "we need 2 bike lane",
    "I took 5 bus lane",
    "4 lane highway is closed",
    "2 cute dogs st",
    "3 shops st",
    "the 3 little pigs road",
    "a one way street",
    "3 dead end street signs",
    // numbers, phones, dates, times
    "5 km",
    "12-34 minutes",
    "10-12 minutes",
    "call 555-123-4567",
    "call 555-1234 Main St",
    "ssn 123-45-6789 Main St",
    "on 2024-12-23 Main St",
    "due 12/23 Main St",
    "ISBN 978-3-16-148410-0 Main St",
    "Open 9-5 Main Street",
    "ages 5-12 Oak Street",
    "won 3-2 Park Road",
    "Score 21-14 Alabama Street",
    "Score 25-30 Alabama Street",
    "Tel 12-345 Main St",
    "Tel 12-34 Main St",
    "pages 10-12 Main Street Journal",
    "open 12-34 Main St",
    "12-34 Minutes Drive",
    // PO box lookalikes
    "PO Box",
    "the APO Box 5",
    "po boxes 12",
    // English
    "I have 3 apples and 2 oranges",
    // Spanish
    "Calle 5",
    "Calle 5 veces",
    "Vamos a la Plaza Mayor 5 veces",
    "Paseo Marítimo 2023",
    "Me quedan 3 minutos",
    "Tengo 2 calles",
    "Via 2",
    "Plaza 3 personas",
    // French
    "Top 10 Avenue Brands",
    "I saw 3 Avenue Q shows",
    "3 avenue Q shows",
    "5 Rue de la Paix Hotel",
    "12 rue Lafayette Merci beaucoup",
    "12 rue de la Paix Je",
    "Meet 12 rue Lafayette Tonight",
    "12 rue de la Paix’s",
    "12 rue de la Paix's",
    "12 rue du Dr. schweitzer",
    "3 rue",
    "10 minutes de route",
    "Il y a 2 places disponibles",
    "J'ai 3 routes",
    "5 route",
    "2 place de plus",
    "il est 10 heures",
    // German / Dutch
    "Ich wohne in der Hauptstraße",
    "Der Weg 5",
    "Es dauert 5 Minuten",
    "Hauptstraße 5 Minuten entfernt",
    "Parkplatz 3",
    "Hauptstraße 2024",
    "Ich bin um 10:30 in der Hauptstraße 5:30",
    "Kerkstraat 10 keer",
    "Kerkstraat 10 tage",
    "Hauptstraße 5 Stunden",
    "Hauptstraße 5 Uhr",
    "Hauptstraße 5 Personen",
    "Hauptstraße 5 Kilometer",
    "Hauptstraße 5 Januar",
    "Hauptstraße 5 di maggio",
    // Italian / Portuguese
    "Calle Mayor 12 de mayo",
    "Calle Mayor 12 hijos",
    "Calle Mayor 12 amigos",
    "Calle Mayor 3 noches",
    "Calle Mayor 3 kilometros",
    "Plaza España 3 de mayo",
    "Via Roma 12 maggio",
    "Via Roma 12 di maggio",
    "Via Roma 10 amici",
    "Via Roma 5 giorni",
    "Rua Augusta 100 reais",
    "Rua Augusta 12 de maio",
    "Avenue Foch 12 de mars",
    "Sent Via Venmo 20",
    "Via Email 5",
    "Via Zelle 20",
    "Via PayPal 50",
    "Via WhatsApp 5",
    "Via Telegram 5",
    "Via Instagram 5",
    "Plaza Hotel 3",
    "Via 2 volte",
    "Via Roma 10:30",
    "Corso 5",
    "Rua 5",
    "Avenida 3 vezes",
    "Faço 2 vezes",
    "Ho 3 piazze",
    // Arabic / Hindi / Swahili are intentionally not matched
    "شارع 12 الملك فهد",
    "मुख्य सड़क 12",
    "Barabara ya Kenyatta 12",
  ];
  it.each(cases)("%j", (text) => {
    expect(found(text)).toEqual([]);
  });

  it("keeps an address-like piece of a URL inside the URL", () => {
    expect(found("https://example.com/maps/123 Main St")).toEqual([]);
    expect(found("https://example.com/a?q=123+Main+Street&x=1")).toEqual([]);
    const text = "go https://example.com/x then 123 Main St";
    expect(found(text)).toEqual(["123 Main St"]);
  });

  it("keeps address-like pieces of the new shapes inside a URL", () => {
    const cases: Array<[string, string[]]> = [
      ["https://example.com/Hauptstrasse 12", []],
      ["https://maps.example.com/?q=12-34 Main St", []],
      ["https://example.com/?q=123 main street", []],
      ["https://example.com/?q=12 rue de la Paix", []],
      ["https://example.com/Calle Mayor 12", []],
      ["https://example.com/?a=PO Box 123", []],
      ["https://example.com/a Hauptstraße 5", ["Hauptstraße 5"]],
      ["https://example.com/a?b=x 12 rue de la Paix", ["12 rue de la Paix"]],
      ["Hauptstraße 5 and https://example.com/Hauptstrasse 12", ["Hauptstraße 5"]],
      ["PO Box 5 then https://x.co/?q=PO Box 6", ["PO Box 5"]],
    ];
    for (const [text, expected] of cases) expect(found(text)).toEqual(expected);
  });

  it("a URL after a stray long-s or Kelvin sign is still one URL, never an address too", () => {
    for (const lead of ["ſ", "K"]) {
      const text = `${lead}https://x.co/?q=12 Oak Lane`;
      const urls = [...text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
      for (const m of findStreetAddresses(text)) {
        for (const [us, ue] of urls) expect(m.start < ue && m.end > us).toBe(false);
      }
    }
  });

  it("does not cross a line break", () => {
    expect(found("123\nMain St")).toEqual([]);
    expect(found("123 Main\nSt")).toEqual([]);
  });
});

describe("mapsUrlForAddress", () => {
  it("builds the Google Maps search link with the address encoded", () => {
    expect(mapsUrlForAddress("123 Main St, Springfield, IL 62701")).toBe(
      "https://www.google.com/maps/search/?api=1&query=123%20Main%20St%2C%20Springfield%2C%20IL%2062701",
    );
  });
});

describe("findStreetAddresses: fuzz", () => {
  const pieces = [
    "123", "Main", "St", "Street", "Ave", "N", "NW", ",", ".", " ", "  ", "\n", "#4", "Apt", "4B", "Springfield", "IL",
    "62701", "https://example.com/a", "https://x.co/12 Main St", "http", "://", "$", ":", "-", "Dr", "é", "😀", "ſ", "K", "Kids", "OK", "Way",
    "SW1A", "2AA", "M5H", "2N2", "Canada", "USA", "5", "miles", "the", "5th",
    "main", "street", "ave", "rd", "Hauptstraße", "Berliner", "Allee", "Kerkstraat", "Calle", "Mayor", "C/", "Via", "Roma",
    "Rua", "rue", "de", "la", "Paix", "12a", "12-34", "123-45", "75002", "Paris", "1012", "AB", "Berlin", "PO", "Box", "P.O.",
    "Post", "Office", "'", "’", "d'", "l'", "in", "is", "bis",
  ];
  function rng(seed: number) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }

  it("never throws, stays in order, never overlaps itself or a URL, and slices back to the text", () => {
    const next = rng(42);
    for (let i = 0; i < 3000; i++) {
      const n = 1 + Math.floor(next() * 14);
      let text = "";
      for (let j = 0; j < n; j++) text += pieces[Math.floor(next() * pieces.length)] + (next() < 0.7 ? " " : "");
      const matches = findStreetAddresses(text);
      let prevEnd = 0;
      for (const m of matches) {
        expect(m.start).toBeGreaterThanOrEqual(prevEnd);
        expect(m.end).toBeGreaterThan(m.start);
        expect(text.slice(m.start, m.end)).toBe(text.slice(m.start, m.end).trim());
        prevEnd = m.end;
      }
      for (const url of text.matchAll(new RegExp(URL_SOURCE, URL_FLAGS))) {
        const us = url.index ?? 0;
        const ue = us + url[0].length;
        for (const m of matches) expect(m.start < ue && m.end > us).toBe(false);
      }
    }
  });

  it("stays fast on long hostile input", () => {
    const inputs = [
      "123 " + "Aaaa ".repeat(10000) + "x",
      "1 ".repeat(25000),
      "1 Main St, " + "Abc ".repeat(10000),
      "1 " + "a ".repeat(25000),
      "1 main " + "road ".repeat(10000),
      "A'".repeat(25000),
      "Aa-".repeat(16000),
      "Haupt" + "straße ".repeat(7000),
      "Calle " + "Mayor ".repeat(8000) + "5",
      "Calle de la ".repeat(5000),
      "1 rue " + "de la ".repeat(8000),
      "12 rue de la " + "Paix ".repeat(10000),
      "12 rue " + "d'l'".repeat(12000),
      "12 rue " + "De ".repeat(16000),
      "12 rue de la Paix" + "-a".repeat(20000),
      "PO Box ".repeat(7000),
      "12-34 ".repeat(8000),
      "12 rue de la Paix, " + "75002 ".repeat(8000),
      "Hauptstraße 5, " + "10115 Berlin ".repeat(4000),
      "'Hauptstraße 5' ".repeat(3000),
      "'".repeat(50000),
      "5 aa bb cc st ".repeat(3500),
      "5 Aa St, " + "Aa, ".repeat(12000),
      "5 Aa St " + "Apt ".repeat(12000),
      "É".repeat(50000),
      "é".repeat(25000),
    ];
    const t0 = Date.now();
    for (const input of inputs) {
      const t1 = Date.now();
      findStreetAddresses(input);
      expect(Date.now() - t1).toBeLessThan(300);
    }
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
