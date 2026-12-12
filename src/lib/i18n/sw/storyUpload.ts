import type { storyUploadEn } from "@/lib/i18n/en/storyUpload";
import { postingRetrying, postingWaiting } from "@/lib/i18n/sw/common";

export const storyUpload: typeof storyUploadEn = {
  retrying: postingRetrying,
  waiting: postingWaiting,
  frameFailed:
    "Video hii haikuweza kutayarishwa kwenye kifaa hiki, kwa hiyo bado haiwezi kuchapishwa. Gusa ili ujaribu tena, au ihifadhi kwenye Picha au Faili kisha uichague kutoka huko.",
  imageUnreadable: "Picha hii haikuweza kufunguliwa kwenye kifaa hiki. Jaribu picha ya skrini au nakala ya JPEG au PNG.",
  unsupportedFile: "Faili hiyo si picha wala video tunayoweza kuchapisha. Tumia picha ya JPEG, PNG, WebP au HEIC, au video ya MP4 au MOV.",
  fileReadFailed: "Faili hiyo haikuweza kusomwa. Ichague tena.",
  failedItem: "Hii haikuweza kupakiwa: {message}",
  addAnother: "Ongeza nyingine",
  slidesLabel: "Story za maandishi za kushiriki",
  editSlide: "Hariri Story {index}",
  removeSlide: "Ondoa Story {index}",
  slidesHint: "Kila moja inashirikiwa kama Story tofauti, kwa mpangilio huu.",
  slidesFull: "Unaweza kuongeza hadi Story {max} za maandishi kwa wakati mmoja.",
  shareTexts: "one: Shiriki Story # | other: Shiriki Story #",
  postingOf: "Inachapisha {current} kati ya {total}…",
  textPartial: "{posted} kati ya {total} zimeshirikiwa. Zilizobaki bado ziko hapa: {reason}",
};
