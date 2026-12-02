import type { gamesEn } from "@/lib/i18n/en/games";

// Progreso personal: nada de puntos, puestos, clasificaciones, premios, rachas ni carreras. Se habla de tú, como en el
// resto de la app. "Sudoku" se queda tal cual.
export const games: typeof gamesEn = {
  title: "Juegos",
  intro: "Pasatiempos para disfrutar a tu ritmo. Tu progreso es solo tuyo: nadie más lo ve.",
  gameLabel: "Juego",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Nivel",
  difficulties: {
    beginner: "Principiante",
    intermediate: "Intermedio",
    expert: "Experto",
  },
  lockedLevel: "{level}, bloqueado",
  lockReason:
    "one: Completa # sudoku más de nivel {level} para desbloquear {next}. | other: Completa # sudokus más de nivel {level} para desbloquear {next}.",
  clearedCount:
    "one: Completaste # sudoku de nivel {level}. | other: Completaste # sudokus de nivel {level}.",
  verifyFirst: "Verifica tu cuenta para jugar. Puedes hacerlo desde Ajustes.",
  loading: "Cargando el sudoku…",
  sudoku: {
    howTo: "Llena cada fila, cada columna y cada recuadro de 3 × 3 con los números del 1 al 9, sin repetir ninguno.",
    keyboardHint:
      "Con teclado: usa las flechas para moverte, los números del 1 al 9 para llenar una casilla, Retroceso para borrarla y N para activar o desactivar las notas.",
    board: "Tablero de sudoku",
    position: "Fila {row}, columna {col}",
    cellGiven: "{position}, {digit}, número fijo del sudoku",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, vacía",
    cellNotes: "{position}, vacía, notas {notes}",
    cellConflict: "{label}, no cumple las reglas",
    pad: "Teclado numérico",
    enterDigit: "Escribir {digit}",
    noteDigit: "Anotar {digit}",
    notes: "Notas",
    erase: "Borrar",
    undo: "Deshacer",
    check: "Revisar",
    nextPuzzle: "Siguiente sudoku",
    startOver: "Empezar de nuevo",
    skipConfirm: "¿Pasar al siguiente sudoku? Se borrará lo que llevas en este.",
    keepPlaying: "Seguir jugando",
    alreadyCleared: "Ya completaste este sudoku. Puedes volver a jugarlo solo por diversión.",
    restored: "Retomas donde lo dejaste en este dispositivo.",
    conflictLegend: "Las casillas con contorno rojo punteado y un ! no cumplen las reglas.",
    solvedTitle: "¡Resuelto!",
    solvedBody: "Todas las filas, columnas y recuadros están completos. ¡Muy bien!",
    solvedAgainBody: "Lo resolviste otra vez. Como ya lo habías completado, cuenta una sola vez.",
    announce: {
      entered: "{digit} en la fila {row}, columna {col}",
      erased: "Casilla borrada en la fila {row}, columna {col}",
      noteOn: "Nota {digit} añadida en la fila {row}, columna {col}",
      noteOff: "Nota {digit} quitada en la fila {row}, columna {col}",
      notesOn: "Notas activadas",
      notesOff: "Notas desactivadas",
      given: "Ese número es fijo: viene con el sudoku.",
      undone: "Deshecho",
      nothingToUndo: "No hay nada que deshacer",
      noConflicts: "Por ahora todo cumple las reglas.",
      conflicts:
        "one: # casilla no cumple las reglas. Está marcada con un contorno rojo punteado. | other: # casillas no cumplen las reglas. Están marcadas con un contorno rojo punteado.",
      fullWithConflicts: "Todas las casillas están llenas, pero hay números repetidos. Usa Revisar para ver dónde.",
      checking: "Revisando tu tablero…",
    },
  },
  celebration: {
    title: "¡Felicidades!",
    unlocked: "Desbloqueaste el nivel {level}.",
    mute: "Silenciar los aplausos",
    unmute: "Activar los aplausos",
    close: "Cerrar",
  },
  errors: {
    invalid: "No se pudo cargar ese sudoku. Prueba con otro.",
    locked: "Ese nivel todavía no está abierto.",
    rate_limited: "Hiciste muchas revisiones seguidas. Tómate un descanso y vuelve a intentarlo.",
    not_solved: "El tablero todavía no coincide con la solución. Usa Revisar para buscar números repetidos.",
    other: "Algo salió mal. Inténtalo de nuevo.",
  },
};
