import type { gamesEn } from "@/lib/i18n/en/games";

// Maendeleo ni yako binafsi: hakuna alama, nafasi, orodha ya washiriki, zawadi, mfululizo wa siku wala mashindano.
// "Sudoku" inabaki kama ilivyo.
export const games: typeof gamesEn = {
  title: "Michezo",
  intro: "Mafumbo ya kufurahia kwa mwendo wako mwenyewe. Maendeleo yako ni yako peke yako: hakuna mwingine anayeyaona.",
  gameLabel: "Mchezo",
  names: {
    sudoku: "Sudoku",
  },
  levelLabel: "Kiwango",
  difficulties: {
    beginner: "Anayeanza",
    intermediate: "Wa kati",
    expert: "Mtaalamu",
  },
  lockedLevel: "{level}, kimefungwa",
  lockReason:
    "one: Kamilisha fumbo # zaidi la kiwango cha {level} ili kufungua {next}. | other: Kamilisha mafumbo # zaidi ya kiwango cha {level} ili kufungua {next}.",
  clearedCount:
    "one: Umekamilisha fumbo # la kiwango cha {level}. | other: Umekamilisha mafumbo # ya kiwango cha {level}.",
  verifyFirst: "Thibitisha akaunti yako ili ucheze. Unaweza kufanya hivyo kwenye Mipangilio.",
  loading: "Fumbo linapakiwa…",
  sudoku: {
    howTo: "Jaza kila safu, kila safuwima na kila kisanduku cha 3 × 3 kwa tarakimu 1 hadi 9, kila tarakimu mara moja tu.",
    keyboardHint:
      "Kwa kibodi: vitufe vya mishale vinasogeza, 1 hadi 9 inajaza kisanduku, Backspace inakifuta, N inawasha au kuzima madokezo.",
    board: "Ubao wa Sudoku",
    position: "Safu {row}, safuwima {col}",
    cellGiven: "{position}, {digit}, sehemu ya fumbo",
    cellEntry: "{position}, {digit}",
    cellEmpty: "{position}, tupu",
    cellNotes: "{position}, tupu, madokezo {notes}",
    cellConflict: "{label}, inavunja kanuni",
    pad: "Vitufe vya namba",
    enterDigit: "Weka {digit}",
    noteDigit: "Dokeza {digit}",
    notes: "Madokezo",
    erase: "Futa",
    undo: "Tendua",
    check: "Kagua",
    nextPuzzle: "Fumbo linalofuata",
    startOver: "Anza upya",
    skipConfirm: "Uende kwenye fumbo linalofuata? Ulichojaza kwenye hili kitafutwa.",
    keepPlaying: "Endelea kucheza",
    alreadyCleared: "Ulishakamilisha fumbo hili awali. Kulicheza tena ni kwa kujifurahisha tu.",
    restored: "Unaendelea ulipoishia kwenye kifaa hiki.",
    conflictLegend: "Visanduku vyenye mstari mwekundu wa vitone na alama ! vinavunja kanuni.",
    solvedTitle: "Limetatuliwa!",
    solvedBody: "Kila safu, safuwima na kisanduku kimekamilika. Hongera!",
    solvedAgainBody: "Limetatuliwa tena. Fumbo hili lilikuwa limeshakamilishwa, kwa hiyo linahesabiwa mara moja tu.",
    announce: {
      entered: "{digit} kwenye safu {row}, safuwima {col}",
      erased: "Safu {row}, safuwima {col} imefutwa",
      noteOn: "Dokezo {digit} limeongezwa kwenye safu {row}, safuwima {col}",
      noteOff: "Dokezo {digit} limeondolewa kwenye safu {row}, safuwima {col}",
      notesOn: "Madokezo yamewashwa",
      notesOff: "Madokezo yamezimwa",
      given: "Namba hiyo ni sehemu ya fumbo.",
      undone: "Imetenduliwa",
      nothingToUndo: "Hakuna cha kutendua",
      noConflicts: "Hadi sasa hakuna kanuni iliyovunjwa.",
      conflicts:
        "one: Kisanduku # kinavunja kanuni. Kina mstari mwekundu wa vitone. | other: Visanduku # vinavunja kanuni. Vina mstari mwekundu wa vitone.",
      fullWithConflicts: "Visanduku vyote vimejaa, lakini baadhi ya namba zinagongana. Tumia Kagua kuona wapi.",
      checking: "Ubao wako unakaguliwa…",
    },
  },
  celebration: {
    title: "Hongera!",
    unlocked: "Umefungua kiwango cha {level}.",
    mute: "Zima sauti ya makofi",
    unmute: "Washa sauti ya makofi",
    close: "Funga",
  },
  errors: {
    invalid: "Fumbo hilo halikuweza kupakiwa. Jaribu jingine.",
    locked: "Kiwango hicho bado hakijafunguliwa.",
    rate_limited: "Hayo ni makaguzi mengi kwa sasa. Pumzika kidogo kisha ujaribu tena.",
    not_solved: "Kuna kitu kwenye ubao ambacho bado hakilingani na fumbo. Tumia Kagua kutafuta migongano.",
    other: "Hitilafu imetokea. Jaribu tena.",
  },
};
