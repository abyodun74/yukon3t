import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// O progresso é compartilhado: nada de pontos, posições ou corridas.
export const circleQuest: typeof circleQuestEn = {
  heading: "Missão Cifrada",
  intro: "Uma sequência de enigmas que este Circle resolve em conjunto, ao longo de vários dias. Cada membro tem uma pista diferente.",
  howTo: {
    heading: "Como jogar em conjunto",
    clues: "Cada nível tem três fragmentos de pista, e você vê só um. Outros membros deste Circle veem os outros.",
    share: "Publique seu fragmento em um dos canais do Circle e peça os outros dois. Ninguém consegue resolver um nível sozinho.",
    answer: "Qualquer pessoa pode digitar a resposta. Quando ela está certa, o próximo nível abre para o Circle inteiro.",
    pace: "Não há relógio nem pressa: com calma, descubram juntos.",
    dismiss: "Entendi",
    show: "Como jogar",
  },
  levelsCount: "one: # nível | other: # níveis",
  start: "Começar a missão",
  starting: "Começando…",
  startNote: "Qualquer pessoa do Circle pode começar. O progresso é compartilhado: um nível resolvido fica resolvido para todos.",
  needsMembers:
    "one: A missão precisa de pelo menos 3 membros neste Circle. Agora ele tem # membro. | other: A missão precisa de pelo menos 3 membros neste Circle. Agora ele tem # membros.",
  paused:
    "Pausada: a missão precisa de pelo menos 3 membros neste Circle. O progresso do seu Circle fica guardado, e a missão continua assim que houver 3 de novo.",
  level: "Nível {level} de {count}",
  yourShard: "Sua pista: fragmento {number} de 3",
  shardNote: "Outros dois membros deste Circle veem os outros fragmentos. Compartilhe o seu em um canal e peça os deles.",
  answerLabel: "A resposta do seu Circle",
  answerHint: "Só letras e algarismos contam: maiúsculas, acentos e espaços não importam.",
  submit: "Conferir resposta",
  checking: "Conferindo…",
  wrong: "Ainda não. Compare as pistas com seu Circle e tente de novo.",
  solved: "Resolvido em conjunto! O próximo nível está aberto.",
  completed: "Resolvido em conjunto! Seu Circle concluiu a missão.",
  complete: "Missão concluída: todos os níveis resolvidos em conjunto.",
  solvedHeading: "Resolvido em conjunto até agora",
  solvedAnswer: "Resposta: {answer}",
  errors: {
    invalid: "Digite uma resposta primeiro (letras e algarismos).",
    unavailable: "Só os membros deste Circle podem jogar a missão dele.",
    rate_limited: "São muitas tentativas por enquanto. Converse com seu Circle e tente de novo daqui a pouco.",
    not_enough_members: "A missão precisa de pelo menos 3 membros neste Circle.",
    paused: "A missão está pausada até este Circle voltar a ter pelo menos 3 membros.",
    not_started: "A missão ainda não começou.",
    stale: "Seu Circle já avançou. Veja como as coisas estão agora.",
    other: "Algo deu errado. Tente de novo.",
  },
};
