import type { circleQuestEn } from "@/lib/i18n/en/circleQuest";

// El progreso es compartido: nada de puntos, puestos ni carreras.
export const circleQuest: typeof circleQuestEn = {
  heading: "Misión Cifrada",
  intro: "Una cadena de acertijos que este Circle resuelve en equipo, a lo largo de varios días. Cada miembro tiene una pista distinta.",
  howTo: {
    heading: "Cómo jugar en equipo",
    clues: "Cada nivel tiene tres fragmentos de pista y tú ves solo uno. Otros miembros de este Circle ven los demás.",
    share: "Publica tu fragmento en uno de los canales del Circle y pide los otros dos. Nadie puede resolver un nivel solo.",
    answer: "Cualquiera puede escribir la respuesta. Si es correcta, el siguiente nivel se abre para todo el Circle.",
    pace: "No hay reloj ni prisa: tómense su tiempo y descúbranlo juntos.",
    dismiss: "Entendido",
    show: "Cómo jugar",
  },
  levelsCount: "one: # nivel | other: # niveles",
  start: "Empezar la misión",
  starting: "Empezando…",
  startNote: "Cualquiera en el Circle puede empezarla. El progreso es compartido: un nivel resuelto queda resuelto para todos.",
  needsMembers:
    "one: La misión necesita al menos 3 miembros en este Circle. Ahora tiene # miembro. | other: La misión necesita al menos 3 miembros en este Circle. Ahora tiene # miembros.",
  paused:
    "En pausa: la misión necesita al menos 3 miembros en este Circle. El progreso de tu Circle se guarda, y la misión sigue en cuanto vuelva a haber 3.",
  level: "Nivel {level} de {count}",
  yourShard: "Tu pista: fragmento {number} de 3",
  shardNote: "Otros dos miembros de este Circle ven los demás fragmentos. Comparte el tuyo en un canal y pide los suyos.",
  answerLabel: "La respuesta de tu Circle",
  answerHint: "Solo cuentan letras y números: mayúsculas, acentos y espacios no importan.",
  submit: "Comprobar respuesta",
  checking: "Comprobando…",
  wrong: "Todavía no. Compara las pistas con tu Circle e inténtalo de nuevo.",
  solved: "¡Resuelto en equipo! El siguiente nivel está abierto.",
  completed: "¡Resuelto en equipo! Tu Circle terminó la misión.",
  complete: "Misión completada: todos los niveles resueltos en equipo.",
  solvedHeading: "Resuelto en equipo hasta ahora",
  solvedAnswer: "Respuesta: {answer}",
  errors: {
    invalid: "Escribe primero una respuesta (letras y números).",
    unavailable: "Solo los miembros de este Circle pueden jugar su misión.",
    rate_limited: "Son muchos intentos por ahora. Coméntalo con tu Circle y vuelve a intentarlo dentro de un rato.",
    not_enough_members: "La misión necesita al menos 3 miembros en este Circle.",
    paused: "La misión está en pausa hasta que este Circle vuelva a tener al menos 3 miembros.",
    not_started: "La misión aún no ha empezado.",
    stale: "Tu Circle ya avanzó. Así están las cosas ahora.",
    other: "Algo salió mal. Inténtalo de nuevo.",
  },
};
