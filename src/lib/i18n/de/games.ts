import type { gamesEn } from "@/lib/i18n/en/games";

// Persönlicher Fortschritt: keine Punkte, Plätze, Ranglisten, Preise, Serien oder Wettläufe. Geduzt wie überall in der
// App. "Sudoku" bleibt, wie es ist.
export const games: typeof gamesEn = {
  title: "Spiele",
  intro: "Rätsel zum Genießen in deinem eigenen Tempo. Dein Fortschritt gehört nur dir: Niemand sonst sieht ihn.",
  gameLabel: "Spiel",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Schwierigkeitsgrad",
  difficulties: {
    beginner: "Anfänger",
    intermediate: "Fortgeschritten",
    expert: "Experte",
  },
  lockedLevel: "{level}, gesperrt",
  lockReason:
    "one: Löse noch # Rätsel der Stufe {level}, um {next} freizuschalten. | other: Löse noch # Rätsel der Stufe {level}, um {next} freizuschalten.",
  clearedCount:
    "one: Du hast # Rätsel der Stufe {level} gelöst. | other: Du hast # Rätsel der Stufe {level} gelöst.",
  verifyFirst: "Bestätige dein Konto, um zu spielen. Das geht in den Einstellungen.",
  loading: "Rätsel wird geladen…",
  sudoku: {
    howTo: "Fülle jede Zeile, jede Spalte und jedes 3 × 3-Feld mit den Ziffern 1 bis 9, jede Ziffer genau einmal.",
    keyboardHint:
      "Mit Tastatur: Pfeiltasten bewegen, 1 bis 9 füllt ein Feld, Rücktaste leert es, N schaltet Notizen ein oder aus.",
    board: "Sudoku-Spielfeld",
    position: "Zeile {row}, Spalte {col}",
    cellGiven: "{position}, {digit}, vorgegeben",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, leer",
    cellNotes: "{position}, leer, Notizen {notes}",
    cellConflict: "{label}, verstößt gegen eine Regel",
    pad: "Ziffernblock",
    enterDigit: "{digit} eintragen",
    noteDigit: "{digit} notieren",
    notes: "Notizen",
    erase: "Löschen",
    undo: "Rückgängig",
    check: "Prüfen",
    nextPuzzle: "Nächstes Rätsel",
    startOver: "Neu anfangen",
    skipConfirm: "Zum nächsten Rätsel wechseln? Was du in diesem eingetragen hast, wird gelöscht.",
    keepPlaying: "Weiterspielen",
    alreadyCleared: "Dieses Rätsel hast du schon gelöst. Noch einmal spielen ist einfach zum Spaß.",
    restored: "Du machst auf diesem Gerät da weiter, wo du aufgehört hast.",
    conflictLegend: "Felder mit gepunktetem rotem Rand und einem ! verstoßen gegen eine Regel.",
    solvedTitle: "Gelöst!",
    solvedBody: "Jede Zeile, Spalte und jedes Feld ist vollständig. Gut gemacht!",
    solvedAgainBody: "Wieder gelöst. Dieses Rätsel war schon gelöst, es zählt also nur einmal.",
    announce: {
      entered: "{digit} in Zeile {row}, Spalte {col}",
      erased: "Zeile {row}, Spalte {col} geleert",
      noteOn: "Notiz {digit} in Zeile {row}, Spalte {col} hinzugefügt",
      noteOff: "Notiz {digit} in Zeile {row}, Spalte {col} entfernt",
      notesOn: "Notizen an",
      notesOff: "Notizen aus",
      given: "Diese Ziffer ist vorgegeben.",
      undone: "Rückgängig gemacht",
      nothingToUndo: "Nichts rückgängig zu machen",
      noConflicts: "Bisher wird keine Regel verletzt.",
      conflicts:
        "one: # Feld verstößt gegen eine Regel. Es hat einen gepunkteten roten Rand. | other: # Felder verstoßen gegen eine Regel. Sie haben einen gepunkteten roten Rand.",
      fullWithConflicts: "Alle Felder sind gefüllt, aber manche Ziffern widersprechen sich. Mit Prüfen siehst du, wo.",
      checking: "Dein Spielfeld wird geprüft…",
    },
  },
  celebration: {
    title: "Glückwunsch!",
    unlocked: "Du hast {level} freigeschaltet.",
    mute: "Applaus stummschalten",
    unmute: "Applaus einschalten",
    close: "Schließen",
  },
  errors: {
    invalid: "Dieses Rätsel konnte nicht geladen werden. Versuch ein anderes.",
    locked: "Diese Stufe ist noch nicht offen.",
    rate_limited: "Das sind gerade sehr viele Prüfungen. Mach eine kurze Pause und versuch es dann noch einmal.",
    not_solved: "Etwas auf dem Spielfeld passt noch nicht zum Rätsel. Mit Prüfen findest du Widersprüche.",
    other: "Etwas ist schiefgelaufen. Versuch es noch einmal.",
  },
};
