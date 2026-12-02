import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// Il progresso è condiviso: niente punti, posizioni o gare.
export const circleQuest: typeof circleQuestEn = {
  heading: "Missione Cifrata",
  intro: "Una catena di enigmi che questo Circle risolve insieme, nell'arco di più giorni. Ogni membro ha un indizio diverso.",
  howTo: {
    heading: "Come giocare insieme",
    clues: "Ogni livello ha tre frammenti di indizio, e tu ne vedi solo uno. Altri membri di questo Circle vedono gli altri.",
    share: "Pubblica il tuo frammento in uno dei canali del Circle e chiedi gli altri due. Nessuno può risolvere un livello da solo.",
    answer: "Chiunque può scrivere la risposta. Se è giusta, il livello successivo si apre per tutto il Circle.",
    pace: "Niente orologio e niente fretta: prendetevi il vostro tempo e arrivateci insieme.",
    dismiss: "Ho capito",
    show: "Come si gioca",
  },
  levelsCount: "one: # livello | other: # livelli",
  start: "Inizia la missione",
  starting: "Avvio…",
  startNote: "Chiunque nel Circle può iniziarla. Il progresso è condiviso: un livello risolto è risolto per tutti.",
  needsMembers:
    "one: La missione richiede almeno 3 membri in questo Circle. Ora ne ha #. | other: La missione richiede almeno 3 membri in questo Circle. Ora ne ha #.",
  paused:
    "In pausa: la missione richiede almeno 3 membri in questo Circle. Il progresso del tuo Circle resta salvato, e la missione riprende appena tornano a essere 3.",
  level: "Livello {level} di {count}",
  yourShard: "Il tuo indizio: frammento {number} di 3",
  shardNote: "Altri due membri di questo Circle vedono gli altri frammenti. Condividi il tuo in un canale e chiedi i loro.",
  answerLabel: "La risposta del tuo Circle",
  answerHint: "Contano solo lettere e cifre: maiuscole, accenti e spazi non hanno importanza.",
  submit: "Verifica la risposta",
  checking: "Verifica in corso…",
  wrong: "Non ancora. Confronta gli indizi con il tuo Circle e riprova.",
  solved: "Risolto insieme! Il livello successivo è aperto.",
  completed: "Risolto insieme! Il tuo Circle ha completato la missione.",
  complete: "Missione completata: ogni livello risolto insieme.",
  solvedHeading: "Risolto insieme finora",
  solvedAnswer: "Risposta: {answer}",
  errors: {
    invalid: "Scrivi prima una risposta (lettere e cifre).",
    unavailable: "Solo i membri di questo Circle possono giocare alla sua missione.",
    rate_limited: "Per ora sono troppi tentativi. Parlane con il tuo Circle e riprova tra un po'.",
    not_enough_members: "La missione richiede almeno 3 membri in questo Circle.",
    paused: "La missione è in pausa finché questo Circle non torna ad avere almeno 3 membri.",
    not_started: "La missione non è ancora iniziata.",
    stale: "Il tuo Circle è già andato avanti. Ecco a che punto siete ora.",
    other: "Qualcosa è andato storto. Riprova.",
  },
};
