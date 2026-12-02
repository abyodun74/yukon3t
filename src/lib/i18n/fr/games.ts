import type { gamesEn } from "@/lib/i18n/en/games";

// Progression personnelle : ni points, ni classement, ni prix, ni série, ni course. Vouvoiement, comme dans le reste de
// l'app. « Sudoku », « Expert » et « Notes » s'écrivent comme en anglais.
export const games: typeof gamesEn = {
  title: "Jeux",
  intro: "Des casse-tête à savourer à votre rythme. Votre progression n'appartient qu'à vous : personne d'autre ne la voit.",
  gameLabel: "Jeu",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Niveau",
  difficulties: {
    beginner: "Débutant",
    intermediate: "Intermédiaire",
    expert: "Expert",
  },
  lockedLevel: "{level}, verrouillé",
  lockReason:
    "one: Terminez encore # grille de niveau {level} pour ouvrir {next}. | other: Terminez encore # grilles de niveau {level} pour ouvrir {next}.",
  clearedCount:
    "one: Vous avez terminé # grille de niveau {level}. | other: Vous avez terminé # grilles de niveau {level}.",
  verifyFirst: "Vérifiez votre compte pour jouer. Vous pouvez le faire depuis les Paramètres.",
  loading: "Chargement de la grille…",
  sudoku: {
    howTo: "Remplissez chaque ligne, chaque colonne et chaque carré de 3 × 3 avec les chiffres de 1 à 9, chacun une seule fois.",
    keyboardHint:
      "Au clavier : les flèches déplacent, 1 à 9 remplit une case, Retour arrière l'efface, N active ou désactive les notes.",
    board: "Grille de sudoku",
    position: "Ligne {row}, colonne {col}",
    cellGiven: "{position}, {digit}, fait partie de la grille",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, vide",
    cellNotes: "{position}, vide, notes {notes}",
    cellConflict: "{label}, enfreint une règle",
    pad: "Pavé numérique",
    enterDigit: "Saisir {digit}",
    noteDigit: "Noter {digit}",
    notes: "Notes",
    erase: "Effacer",
    undo: "Annuler",
    check: "Vérifier",
    nextPuzzle: "Grille suivante",
    startOver: "Recommencer",
    skipConfirm: "Passer à la grille suivante ? Ce que vous avez rempli sur celle-ci sera effacé.",
    keepPlaying: "Continuer à jouer",
    alreadyCleared: "Vous avez déjà terminé cette grille. La rejouer, c'est juste pour le plaisir.",
    restored: "Vous reprenez là où vous vous étiez arrêté sur cet appareil.",
    conflictLegend: "Les cases entourées de pointillés rouges et marquées d'un ! enfreignent une règle.",
    solvedTitle: "Résolu !",
    solvedBody: "Chaque ligne, colonne et carré est complet. Bravo !",
    solvedAgainBody: "Résolue à nouveau. Cette grille était déjà terminée, elle ne compte donc qu'une fois.",
    announce: {
      entered: "{digit} en ligne {row}, colonne {col}",
      erased: "Case effacée en ligne {row}, colonne {col}",
      noteOn: "Note {digit} ajoutée en ligne {row}, colonne {col}",
      noteOff: "Note {digit} retirée en ligne {row}, colonne {col}",
      notesOn: "Notes activées",
      notesOff: "Notes désactivées",
      given: "Ce chiffre fait partie de la grille.",
      undone: "Annulé",
      nothingToUndo: "Rien à annuler",
      noConflicts: "Aucune règle n'est enfreinte pour l'instant.",
      conflicts:
        "one: # case enfreint une règle. Elle est entourée de pointillés rouges. | other: # cases enfreignent une règle. Elles sont entourées de pointillés rouges.",
      fullWithConflicts: "Toutes les cases sont remplies, mais certains chiffres se contredisent. Utilisez Vérifier pour voir où.",
      checking: "Vérification de votre grille…",
    },
  },
  celebration: {
    title: "Félicitations !",
    unlocked: "Vous avez débloqué le niveau {level}.",
    mute: "Couper les applaudissements",
    unmute: "Activer les applaudissements",
    close: "Fermer",
  },
  errors: {
    invalid: "Impossible de charger cette grille. Essayez-en une autre.",
    locked: "Ce niveau n'est pas encore ouvert.",
    rate_limited: "Cela fait beaucoup de vérifications pour le moment. Faites une petite pause et réessayez.",
    not_solved: "Quelque chose sur la grille ne correspond pas encore. Utilisez Vérifier pour repérer les erreurs de règle.",
    other: "Une erreur s'est produite. Réessayez.",
  },
};
