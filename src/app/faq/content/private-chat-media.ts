import type { Locale } from "@/lib/i18n/locales";

// The extra paragraph of "Can I save a photo or video from a chat to my phone?" (save-chat-photo-video), shown only
// while new chat media is private (CHAT_MEDIA_PRIVATE=all; CLAUDE.md "Private chat media", Phase 3). Plain text (no FAQ
// markup), every language.
export const PRIVATE_CHAT_MEDIA_NOTE: Record<Locale, string> = {
  en: "New photos and videos in chats are kept in private storage, so saving one goes through the same checks as opening it: only people who are in that chat now can save it.",
  es: "Las fotos y los videos nuevos de los chats se guardan en un almacenamiento privado, así que guardar uno pasa por las mismas comprobaciones que abrirlo: solo pueden guardarlo las personas que están ahora en ese chat.",
  fr: "Les nouvelles photos et vidéos des discussions sont conservées dans un stockage privé : en enregistrer une passe donc par les mêmes vérifications que l'ouvrir, et seules les personnes qui sont actuellement dans cette discussion peuvent l'enregistrer.",
  pt: "As fotos e os vídeos novos das conversas ficam em um armazenamento privado, então salvar um deles passa pelas mesmas verificações que abri-lo: só quem está nessa conversa agora pode salvá-lo.",
  ar: "تُحفظ الصور والفيديوهات الجديدة في المحادثات في مساحة تخزين خاصة، لذلك يمرّ حفظ أيٍّ منها بالتحققات نفسها التي يمرّ بها فتحه: لا يستطيع حفظه إلا من هم في تلك المحادثة الآن.",
  de: "Neue Fotos und Videos in Chats werden in einem privaten Speicher aufbewahrt. Wer eines speichern will, durchläuft deshalb dieselben Prüfungen wie beim Öffnen: Nur Personen, die jetzt in diesem Chat sind, können es speichern.",
  it: "Le nuove foto e i nuovi video nelle chat sono conservati in uno spazio di archiviazione privato, quindi salvarne uno passa per gli stessi controlli dell'aprirlo: possono salvarlo solo le persone che fanno parte di quella chat in questo momento.",
  hi: "चैट की नई फ़ोटो और वीडियो प्राइवेट स्टोरेज में रखी जाती हैं, इसलिए किसी को सेव करने पर वही जाँच होती है जो उसे खोलने पर होती है: उसे सिर्फ़ वही लोग सेव कर सकते हैं जो अभी उस चैट में हैं।",
  sw: "Picha na video mpya za mazungumzo huhifadhiwa kwenye hifadhi ya faragha, kwa hiyo kuhifadhi moja hupitia ukaguzi uleule wa kuifungua: ni watu walio kwenye mazungumzo hayo sasa tu wanaoweza kuihifadhi.",
};
