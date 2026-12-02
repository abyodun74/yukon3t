import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// La progression est partagée : ni points, ni classement, ni course.
export const circleQuest: typeof circleQuestEn = {
  heading: "Quête du chiffre",
  intro: "Une suite d'énigmes que ce Circle résout ensemble, sur plusieurs jours. Chaque membre détient un indice différent.",
  howTo: {
    heading: "Comment jouer ensemble",
    clues: "Chaque niveau a trois fragments d'indice, et vous n'en voyez qu'un. D'autres membres de ce Circle voient les autres.",
    share: "Publiez votre fragment dans un des canaux du Circle et demandez les deux autres. Personne ne peut résoudre un niveau seul.",
    answer: "Tout le monde peut saisir la réponse. Si elle est juste, le niveau suivant s'ouvre pour tout le Circle.",
    pace: "Pas de chrono, pas de hâte : prenez votre temps et trouvez la solution ensemble.",
    dismiss: "Compris",
    show: "Comment jouer",
  },
  levelsCount: "one: # niveau | other: # niveaux",
  start: "Lancer la quête",
  starting: "Lancement…",
  startNote: "N'importe quel membre du Circle peut la lancer. La progression est partagée : un niveau résolu l'est pour tout le monde.",
  needsMembers:
    "one: La quête demande au moins 3 membres dans ce Circle. Il en a # pour l'instant. | other: La quête demande au moins 3 membres dans ce Circle. Il en a # pour l'instant.",
  paused:
    "En pause : la quête demande au moins 3 membres dans ce Circle. La progression de votre Circle est conservée, et la quête reprend dès qu'il y a de nouveau 3 membres.",
  level: "Niveau {level} sur {count}",
  yourShard: "Votre indice : fragment {number} sur 3",
  shardNote: "Deux autres membres de ce Circle voient les autres fragments. Partagez le vôtre dans un canal et demandez les leurs.",
  answerLabel: "La réponse de votre Circle",
  answerHint: "Seuls les lettres et les chiffres comptent : majuscules, accents et espaces n'ont pas d'importance.",
  submit: "Vérifier la réponse",
  checking: "Vérification…",
  wrong: "Pas tout à fait. Comparez les indices avec votre Circle et réessayez.",
  solved: "Résolu ensemble ! Le niveau suivant est ouvert.",
  completed: "Résolu ensemble ! Votre Circle a terminé la quête.",
  complete: "Quête terminée : tous les niveaux résolus ensemble.",
  solvedHeading: "Résolu ensemble jusqu'ici",
  solvedAnswer: "Réponse : {answer}",
  errors: {
    invalid: "Saisissez d'abord une réponse (lettres et chiffres).",
    unavailable: "Seuls les membres de ce Circle peuvent jouer à sa quête.",
    rate_limited: "Cela fait beaucoup d'essais pour le moment. Parlez-en avec votre Circle et réessayez un peu plus tard.",
    not_enough_members: "La quête demande au moins 3 membres dans ce Circle.",
    paused: "La quête est en pause jusqu'à ce que ce Circle ait de nouveau au moins 3 membres.",
    not_started: "La quête n'a pas encore commencé.",
    stale: "Votre Circle est déjà passé à la suite. Voici où vous en êtes maintenant.",
    other: "Une erreur s'est produite. Réessayez.",
  },
};
