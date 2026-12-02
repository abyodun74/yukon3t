import type { gamesEn } from "@/lib/i18n/en/games";

// Progresso personale: niente punti, posizioni, classifiche, premi, serie o gare. Si dà del tu, come nel resto
// dell'app. "Sudoku" resta com'è.
export const games: typeof gamesEn = {
  title: "Giochi",
  intro: "Rompicapi da gustare con calma, al tuo ritmo. I tuoi progressi sono solo tuoi: nessun altro li vede.",
  gameLabel: "Gioco",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Livello",
  difficulties: {
    beginner: "Principiante",
    intermediate: "Intermedio",
    expert: "Esperto",
  },
  lockedLevel: "{level}, bloccato",
  lockReason:
    "one: Completa ancora # sudoku di livello {level} per aprire {next}. | other: Completa ancora # sudoku di livello {level} per aprire {next}.",
  clearedCount:
    "one: Hai completato # sudoku di livello {level}. | other: Hai completato # sudoku di livello {level}.",
  verifyFirst: "Verifica il tuo account per giocare. Puoi farlo dalle Impostazioni.",
  loading: "Caricamento del sudoku…",
  sudoku: {
    howTo: "Riempi ogni riga, ogni colonna e ogni riquadro 3 × 3 con le cifre da 1 a 9, ciascuna una sola volta.",
    keyboardHint:
      "Con la tastiera: le frecce spostano, da 1 a 9 riempi una casella, Backspace la svuota, N attiva o disattiva le note.",
    board: "Griglia del sudoku",
    position: "Riga {row}, colonna {col}",
    cellGiven: "{position}, {digit}, parte del sudoku",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, vuota",
    cellNotes: "{position}, vuota, note {notes}",
    cellConflict: "{label}, viola una regola",
    pad: "Tastierino numerico",
    enterDigit: "Inserisci {digit}",
    noteDigit: "Annota {digit}",
    notes: "Note",
    erase: "Cancella",
    undo: "Annulla",
    check: "Controlla",
    nextPuzzle: "Sudoku successivo",
    startOver: "Ricomincia",
    skipConfirm: "Passare al sudoku successivo? Quello che hai inserito in questo verrà cancellato.",
    keepPlaying: "Continua a giocare",
    alreadyCleared: "Hai già completato questo sudoku. Rigiocarlo è solo per divertimento.",
    restored: "Riprendi da dove avevi lasciato su questo dispositivo.",
    conflictLegend: "Le caselle con il bordo rosso tratteggiato e un ! violano una regola.",
    solvedTitle: "Risolto!",
    solvedBody: "Ogni riga, colonna e riquadro è completo. Ben fatto!",
    solvedAgainBody: "Risolto di nuovo. Questo sudoku era già completato, quindi conta una sola volta.",
    announce: {
      entered: "{digit} nella riga {row}, colonna {col}",
      erased: "Svuotata la riga {row}, colonna {col}",
      noteOn: "Nota {digit} aggiunta nella riga {row}, colonna {col}",
      noteOff: "Nota {digit} tolta nella riga {row}, colonna {col}",
      notesOn: "Note attive",
      notesOff: "Note disattivate",
      given: "Quel numero fa parte del sudoku.",
      undone: "Annullato",
      nothingToUndo: "Niente da annullare",
      noConflicts: "Finora nessuna regola è violata.",
      conflicts:
        "one: # casella viola una regola. Ha un bordo rosso tratteggiato. | other: # caselle violano una regola. Hanno un bordo rosso tratteggiato.",
      fullWithConflicts: "Tutte le caselle sono piene, ma alcuni numeri si scontrano. Usa Controlla per vedere dove.",
      checking: "Controllo della griglia…",
    },
  },
  celebration: {
    title: "Congratulazioni!",
    unlocked: "Hai sbloccato il livello {level}.",
    mute: "Disattiva l'applauso",
    unmute: "Attiva l'applauso",
    close: "Chiudi",
  },
  errors: {
    invalid: "Non è stato possibile caricare quel sudoku. Provane un altro.",
    locked: "Quel livello non è ancora aperto.",
    rate_limited: "Sono tanti controlli per ora. Fai una breve pausa e riprova.",
    not_solved: "Qualcosa sulla griglia non torna ancora con il sudoku. Usa Controlla per cercare i conflitti.",
    other: "Qualcosa è andato storto. Riprova.",
  },
};
