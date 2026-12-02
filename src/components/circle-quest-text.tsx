"use client";

import { createAreaText } from "@/components/ui-text";
import { circleQuestEn } from "@/lib/i18n/en/circleQuest";

const circleQuest = createAreaText(circleQuestEn);

/** Mounted by the Circles layout: the Circle page's Cipher Quest section. */
export const CircleQuestTextProvider = circleQuest.Provider;
export const useCircleQuestText = circleQuest.useText;
