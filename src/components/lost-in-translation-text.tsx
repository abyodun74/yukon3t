"use client";

import { createAreaText } from "@/components/ui-text";
import { lostInTranslationEn } from "@/lib/i18n/en/lostInTranslation";

const lostInTranslation = createAreaText(lostInTranslationEn);

/** Mounted by the Messages layout: the 1:1 chat's Lost in Translation button, card and game sheet. */
export const LostInTranslationTextProvider = lostInTranslation.Provider;
export const useLostInTranslationText = lostInTranslation.useText;
