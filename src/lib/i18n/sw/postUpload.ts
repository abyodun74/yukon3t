import type { postUploadEn } from "@/lib/i18n/en/postUpload";
import { postingErrors } from "@/lib/i18n/sw/common";

export const postUpload: typeof postUploadEn = {
  // Upload failure codes with a sentence of their own (offline, upload_timeout, storage_*, presign_failed...).
  errors: postingErrors,
  retry: "Jaribu tena",
  retrying: "Inajaribu tena...",
  restored: "Chapisho lako halikutumwa. Limerudi kwenye kihariri.",
  repick: "Picha au video hiyo haiwezi tena kusomwa kwenye kifaa hiki. Ichague tena kisha ugonge Chapisha.",
  timeout: "Kuchapisha kulichukua muda mrefu sana na kukasimama. Chapisho lako bado liko hapa. Gusa Jaribu tena.",
  network: "Imeshindwa kufikia seva, kwa hiyo chapisho lako halikutumwa. Bado liko hapa. Angalia muunganisho wako kisha ugonge Jaribu tena.",
  uploadFailed: "Picha au video haikumaliza kupakiwa. Chapisho lako bado liko hapa. Gusa Jaribu tena.",
  serverError: "Kuna hitilafu upande wetu. Chapisho lako bado liko hapa. Gusa Jaribu tena. Ikiwa tayari lilichapishwa, halitachapishwa mara mbili.",
  somethingWrong: "Kuna hitilafu wakati wa kuchapisha. Chapisho lako bado liko hapa. Gusa Jaribu tena.",
  rateLimitedRetry: "Majaribio mengi sana kwa muda mfupi. Subiri dakika moja kisha ugonge Jaribu tena.",
  unauthorized: "Umetoka kwenye akaunti. Ingia tena kisha uchapishe.",
};
