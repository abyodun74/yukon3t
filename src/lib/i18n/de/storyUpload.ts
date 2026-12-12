import type { storyUploadEn } from "@/lib/i18n/en/storyUpload";
import { postingRetrying, postingWaiting } from "@/lib/i18n/de/common";

export const storyUpload: typeof storyUploadEn = {
  retrying: postingRetrying,
  waiting: postingWaiting,
  frameFailed:
    "Dieses Video konnte auf diesem Gerät nicht vorbereitet werden, deshalb lässt es sich noch nicht posten. Tippe, um es erneut zu versuchen, oder speichere es in Fotos oder Dateien und wähle es von dort aus.",
  imageUnreadable: "Dieses Foto konnte auf diesem Gerät nicht geöffnet werden. Probiere einen Screenshot oder eine Kopie als JPEG oder PNG.",
  unsupportedFile: "Diese Datei ist kein Foto oder Video, das wir posten können. Nutze ein Foto als JPEG, PNG, WebP oder HEIC oder ein Video als MP4 oder MOV.",
  fileReadFailed: "Diese Datei konnte nicht gelesen werden. Wähle sie erneut aus.",
  failedItem: "Dieses konnte nicht hochgeladen werden: {message}",
  addAnother: "Weitere hinzufügen",
  slidesLabel: "Text-Stories zum Teilen",
  editSlide: "Story {index} bearbeiten",
  removeSlide: "Story {index} entfernen",
  slidesHint: "Jede wird in dieser Reihenfolge als eigene Story geteilt.",
  slidesFull: "Du kannst bis zu {max} Text-Stories auf einmal hinzufügen.",
  shareTexts: "one: # Story teilen | other: # Stories teilen",
  postingOf: "{current} von {total} wird gepostet…",
  textPartial: "{posted} von {total} wurden geteilt. Die übrigen sind noch da: {reason}",
};
