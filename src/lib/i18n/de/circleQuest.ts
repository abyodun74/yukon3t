import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// Der Fortschritt gehört allen gemeinsam: keine Punkte, keine Plätze, kein Wettlauf.
export const circleQuest: typeof circleQuestEn = {
  heading: "Chiffre-Quest",
  intro: "Eine Kette von Rätseln, die dieser Circle gemeinsam löst, über mehrere Tage. Jedes Mitglied hat einen anderen Hinweis.",
  howTo: {
    heading: "So spielt ihr zusammen",
    clues: "Jedes Level hat drei Hinweisteile, und du siehst nur eins davon. Andere Mitglieder dieses Circles sehen die anderen.",
    share: "Poste dein Teil in einem der Kanäle des Circles und frag nach den anderen beiden. Allein kann niemand ein Level lösen.",
    answer: "Alle können die Antwort eingeben. Stimmt sie, öffnet sich das nächste Level für den ganzen Circle.",
    pace: "Keine Uhr, keine Eile: Nehmt euch Zeit und findet es gemeinsam heraus.",
    dismiss: "Verstanden",
    show: "So geht's",
  },
  levelsCount: "one: # Level | other: # Levels",
  start: "Quest starten",
  starting: "Wird gestartet…",
  startNote: "Alle im Circle können sie starten. Der Fortschritt wird geteilt: Ein gelöstes Level ist für alle gelöst.",
  needsMembers:
    "one: Die Quest braucht mindestens 3 Mitglieder in diesem Circle. Gerade hat er # Mitglied. | other: Die Quest braucht mindestens 3 Mitglieder in diesem Circle. Gerade hat er # Mitglieder.",
  paused:
    "Pausiert: Die Quest braucht mindestens 3 Mitglieder in diesem Circle. Der Fortschritt deines Circles bleibt erhalten, und die Quest geht weiter, sobald es wieder 3 sind.",
  level: "Level {level} von {count}",
  yourShard: "Dein Hinweis: Teil {number} von 3",
  shardNote: "Zwei andere Mitglieder dieses Circles sehen die anderen Teile. Teile deins in einem Kanal und frag nach ihren.",
  answerLabel: "Die Antwort deines Circles",
  answerHint: "Nur Buchstaben und Ziffern zählen: Großschreibung, Akzente und Leerzeichen sind egal.",
  submit: "Antwort prüfen",
  checking: "Wird geprüft…",
  wrong: "Noch nicht ganz. Vergleicht die Hinweise im Circle und versucht es noch einmal.",
  solved: "Gemeinsam gelöst! Das nächste Level ist offen.",
  completed: "Gemeinsam gelöst! Dein Circle hat die Quest geschafft.",
  complete: "Quest geschafft: jedes Level gemeinsam gelöst.",
  solvedHeading: "Bisher gemeinsam gelöst",
  solvedAnswer: "Antwort: {answer}",
  errors: {
    invalid: "Gib zuerst eine Antwort ein (Buchstaben und Ziffern).",
    unavailable: "Nur Mitglieder dieses Circles können seine Quest spielen.",
    rate_limited: "Das sind gerade viele Versuche. Sprecht im Circle darüber und versucht es später noch einmal.",
    not_enough_members: "Die Quest braucht mindestens 3 Mitglieder in diesem Circle.",
    paused: "Die Quest ist pausiert, bis dieser Circle wieder mindestens 3 Mitglieder hat.",
    not_started: "Die Quest hat noch nicht begonnen.",
    stale: "Dein Circle ist schon weiter. So sieht es jetzt aus.",
    other: "Etwas ist schiefgelaufen. Versuch es noch einmal.",
  },
};
