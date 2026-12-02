import type { LedgerText } from "@/lib/circle-quest/lighthouse-ledger";

// German, informal "du", quotation marks „…“ (as src/lib/i18n/de). SERVER-ONLY, see en.ts.
export const ledgerDe: LedgerText = {
  title: "Das Logbuch des Leuchtturms",
  levels: [
    {
      title: "Die roten Buchstaben",
      story:
        "Der alte Leuchtturmwärter hat ein Logbuch voller Geheimnisse hinterlassen. Seine erste Seite verbirgt ein Wort, geschrieben in fünf roten Buchstaben mit der eigenen Geheimschrift des Wärters. Trag die Teile deines Circles zusammen, entschlüssle das Wort und gib es ein.",
    },
    {
      title: "Die vier Laternen",
      story:
        "Die zweite Seite zeigt eine Skizze des Laternenraums. Er hat vier Fenster, nach Norden, Osten, Süden und Westen; im Uhrzeigersinn folgen sie in dieser Reihenfolge, und nach Westen kommt wieder Norden. In jedem Fenster hängt eine Laterne, nummeriert von 1 bis 4, und jede Laterne brennt ein anderes Öl: rot, grün, blau oder weiß. Die Antwort sind die Nummern der Laternen im Nord-, Ost-, Süd- und Westfenster, in dieser Reihenfolge (vier Ziffern).",
    },
    {
      title: "Der gekachelte Boden",
      story:
        "Die dritte Seite zeigt den Boden des Lampenraums: neun quadratische Fliesen in drei Reihen und drei Spalten, jede mit einer anderen Zahl. Die Reihen werden von oben gezählt, die Spalten von links.",
    },
    {
      title: "Der Gang des Wärters",
      story:
        "Die vierte Seite ist eine Karte der Insel, ein Raster aus Feldern mit dem Turm nahe einer Ecke. Die Notizen des Wärters zeichnen einen Gang nach, den er in einer stürmischen Nacht vom Turm aus gemacht hat. Irgendwo unterwegs hat er eine Truhe vergraben.",
    },
    {
      title: "Die letzte Seite",
      story:
        "Die letzte Seite legt ein Raster aus Buchstaben über die Karte der Insel und verbirgt ein letztes Wort. Du brauchst jede Antwort, die dein Circle bisher gefunden hat.",
    },
  ],
  lines: {
    l1Cipher: "Auf der ersten Seite des Logbuchs stehen fünf Buchstaben in roter Tinte: {letters}.",
    l1Key: "In das Messing der Lampe ist das Schlüsselwort des Wärters geritzt: {key}.",
    l1Method:
      "Die Methode des Wärters: Schreib das Schlüsselwort unter das geheime Wort und wiederhole es so oft wie nötig. Schieb jeden Buchstaben des geheimen Worts im Alphabet von A bis Z um so viele Stellen weiter, wie die Stelle seines Schlüsselbuchstabens angibt (A = 1, B = 2 … Z = 26); nach Z geht es wieder bei A weiter. Das Ergebnis ist das, was er rot geschrieben hat.",
    l1Example: "Zum Beispiel wird der Buchstabe {plain} mit dem Schlüsselbuchstaben {key} darunter zu {cipher}.",
    l2ClockwiseAfter:
      "Im Uhrzeigersinn hängt im Fenster direkt nach dem Fenster von Laterne {a} die Laterne {b}.",
    l2LanternColour: "Laterne {n} brennt Öl der Farbe {colour}.",
    l2ColourHigher:
      "Die Laterne mit Öl der Farbe {colour1} hat eine höhere Nummer als die Laterne mit Öl der Farbe {colour2}.",
    l2Opposite: "Die Laternen {a} und {b} zeigen in entgegengesetzte Richtungen.",
    l2NotWindow: "Laterne {n} hängt nicht im Fenster nach {window}.",
    l2ColourOpposite:
      "Die Laternen mit Öl der Farbe {colour1} und Öl der Farbe {colour2} zeigen in entgegengesetzte Richtungen.",
    l2SumWindows: "Die Nummern der Laternen in den Fenstern nach {window1} und nach {window2} ergeben zusammen {total}.",
    l2ColourWindow: "Die Laterne mit Öl der Farbe {colour} hängt im Fenster nach {window}.",
    l3Tile: "Die Fliese in Reihe {row}, Spalte {column} zeigt die Zahl {number}.",
    l3Rule:
      "Der Wärter hat die Fliesen so gelegt, dass jede Reihe, jede Spalte und beide Diagonalen von Ecke zu Ecke dieselbe Summe ergeben.",
    l3Question: "Die Antwort ist die Zahl auf der Fliese in Reihe {row}, Spalte {column}.",
    l3Hint:
      "Eine Notiz am Rand: Auf so einem Boden trägt die mittlere Fliese immer ein Drittel der Summe, die jede Reihe ergibt.",
    l4Start: "Der Wärter verließ den Turm auf Feld {cell}, mit Blick in Kursrichtung {bearing}°.",
    l4Straight: "Er ging {steps} Felder geradeaus.",
    l4TurnRight: "Er drehte sich um {degrees}° nach rechts und ging dann {steps} Felder.",
    l4TurnLeft: "Er drehte sich um {degrees}° nach links und ging dann {steps} Felder.",
    l4Continued: "Die zweite Hälfte des Gangs, weiter von dort, wo die erste endete:",
    l4Grid:
      "Die Spalten der Karte tragen die Buchstaben A bis H von Westen nach Osten, ihre Reihen die Zahlen 1 bis 8 von Süden nach Norden.",
    l4Bearings:
      "Kursrichtungen werden im Uhrzeigersinn ab Norden gemessen: 0° ist Norden, 90° Osten, 180° Süden und 270° Westen. In Richtung 45°, 135°, 225° oder 315° führt jeder Schritt ein Feld diagonal (eine Spalte und eine Reihe zugleich). Jede Drehung geschieht auf der Stelle, vor dem Gehen.",
    l4Question:
      "Er vergrub die Truhe auf dem einzigen Feld, das sein Gang zweimal betreten hat (das Feld des Turms zählt mit). Die Antwort ist dieses Feld, erst der Buchstabe der Spalte, dann die Zahl der Reihe, geschrieben wie {example}.",
    l5TopHalf: "Die obere Hälfte der letzten Seite (Spalten A bis H, von links nach rechts):",
    l5BottomHalf: "Die untere Hälfte der letzten Seite (Spalten A bis H, von links nach rechts):",
    l5Row: "Reihe {row}: {letters}",
    l5Start:
      "Beginne auf dem Feld, auf dem die Truhe vergraben wurde (die Antwort auf Level 4). Das Buchstabenraster nutzt dieselben Felder wie die Karte der Insel.",
    l5Moves:
      "Nimm die Antwort auf Level 2 als vier Züge, eine Ziffer pro Zug: Geh so viele Felder nach Norden, dann nach Osten, dann nach Süden, dann nach Westen. Geh danach so viele Felder nach Norden, wie die Antwort auf Level 3 angibt. Läuft ein Zug über den Rand der Karte hinaus, geht es am gegenüberliegenden Rand weiter.",
    l5Read: "Schreib der Reihe nach den Buchstaben auf dem Feld auf, auf dem jeder der fünf Züge endet.",
    l5Decode:
      "Mach die Geheimschrift des Wärters aus Level 1 rückgängig, mit der Antwort auf Level 1 als Schlüsselwort: Schieb jeden Buchstaben im Alphabet von A bis Z um so viele Stellen zurück, wie die Stelle seines Schlüsselbuchstabens angibt (A = 1, B = 2 … Z = 26); vor A geht es bei Z weiter. Die fünf Buchstaben, die du erhältst, sind die endgültige Antwort.",
  },
  vocab: {
    north: "Norden",
    east: "Osten",
    south: "Süden",
    west: "Westen",
    red: "Rot",
    green: "Grün",
    blue: "Blau",
    white: "Weiß",
  },
};
