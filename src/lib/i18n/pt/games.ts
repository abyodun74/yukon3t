import type { gamesEn } from "@/lib/i18n/en/games";

// Progresso pessoal: nada de pontos, posições, classificações, prêmios, sequências ou corridas. Trata por "você", como
// o resto do app. "Sudoku" fica como está.
export const games: typeof gamesEn = {
  title: "Jogos",
  intro: "Quebra-cabeças para curtir no seu ritmo. Seu progresso é só seu: ninguém mais vê.",
  gameLabel: "Jogo",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Nível",
  difficulties: {
    beginner: "Iniciante",
    intermediate: "Intermediário",
    expert: "Especialista",
  },
  lockedLevel: "{level}, bloqueado",
  lockReason:
    "one: Conclua mais # sudoku do nível {level} para abrir {next}. | other: Conclua mais # sudokus do nível {level} para abrir {next}.",
  clearedCount:
    "one: Você concluiu # sudoku do nível {level}. | other: Você concluiu # sudokus do nível {level}.",
  verifyFirst: "Verifique sua conta para jogar. Você pode fazer isso em Configurações.",
  loading: "Carregando o sudoku…",
  sudoku: {
    howTo: "Preencha cada linha, cada coluna e cada quadrado de 3 × 3 com os números de 1 a 9, cada um uma única vez.",
    keyboardHint:
      "No teclado: as setas movem, de 1 a 9 preenche uma casa, Backspace apaga e N liga ou desliga as notas.",
    board: "Tabuleiro de sudoku",
    position: "Linha {row}, coluna {col}",
    cellGiven: "{position}, {digit}, parte do sudoku",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, vazia",
    cellNotes: "{position}, vazia, notas {notes}",
    cellConflict: "{label}, quebra uma regra",
    pad: "Teclado numérico",
    enterDigit: "Digitar {digit}",
    noteDigit: "Anotar {digit}",
    notes: "Notas",
    erase: "Apagar",
    undo: "Desfazer",
    check: "Conferir",
    nextPuzzle: "Próximo sudoku",
    startOver: "Recomeçar",
    skipConfirm: "Ir para o próximo sudoku? O que você preencheu neste será apagado.",
    keepPlaying: "Continuar jogando",
    alreadyCleared: "Você já concluiu este sudoku antes. Jogar de novo é só por diversão.",
    restored: "Você continua de onde parou neste dispositivo.",
    conflictLegend: "Casas com contorno vermelho pontilhado e um ! quebram uma regra.",
    solvedTitle: "Resolvido!",
    solvedBody: "Todas as linhas, colunas e quadrados estão completos. Muito bem!",
    solvedAgainBody: "Resolvido de novo. Este sudoku já estava concluído, então conta uma vez só.",
    announce: {
      entered: "{digit} na linha {row}, coluna {col}",
      erased: "Apagada a linha {row}, coluna {col}",
      noteOn: "Nota {digit} adicionada na linha {row}, coluna {col}",
      noteOff: "Nota {digit} removida na linha {row}, coluna {col}",
      notesOn: "Notas ligadas",
      notesOff: "Notas desligadas",
      given: "Esse número faz parte do sudoku.",
      undone: "Desfeito",
      nothingToUndo: "Nada para desfazer",
      noConflicts: "Por enquanto nenhuma regra foi quebrada.",
      conflicts:
        "one: # casa quebra uma regra. Ela está marcada com um contorno vermelho pontilhado. | other: # casas quebram uma regra. Elas estão marcadas com um contorno vermelho pontilhado.",
      fullWithConflicts: "Todas as casas estão preenchidas, mas alguns números se repetem. Use Conferir para ver onde.",
      checking: "Conferindo seu tabuleiro…",
    },
  },
  celebration: {
    title: "Parabéns!",
    unlocked: "Você desbloqueou o nível {level}.",
    mute: "Silenciar os aplausos",
    unmute: "Ativar os aplausos",
    close: "Fechar",
  },
  errors: {
    invalid: "Não foi possível carregar esse sudoku. Tente outro.",
    locked: "Esse nível ainda não está aberto.",
    rate_limited: "São muitas conferências por agora. Faça uma pausa e tente de novo.",
    not_solved: "Algo no tabuleiro ainda não bate com o sudoku. Use Conferir para procurar repetições.",
    other: "Algo deu errado. Tente de novo.",
  },
};
