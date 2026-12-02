import type { Dictionary } from "@/lib/i18n/en";
import { account } from "@/lib/i18n/es/account";
import { advertise } from "@/lib/i18n/es/advertise";
import { appLinks } from "@/lib/i18n/es/appLinks";
import { calls } from "@/lib/i18n/es/calls";
import { challenges } from "@/lib/i18n/es/challenges";
import { circleQuest } from "@/lib/i18n/es/circleQuest";
import { lostInTranslation } from "@/lib/i18n/es/lostInTranslation";
import { games } from "@/lib/i18n/es/games";
import { circleShare } from "@/lib/i18n/es/circleShare";
import { collabShare } from "@/lib/i18n/es/collabShare";
import { circles } from "@/lib/i18n/es/circles";
import { collab } from "@/lib/i18n/es/collab";
import { commentTools } from "@/lib/i18n/es/commentTools";
import { feed } from "@/lib/i18n/es/feed";
import { gifts } from "@/lib/i18n/es/gifts";
import { invite } from "@/lib/i18n/es/invite";
import { live } from "@/lib/i18n/es/live";
import { messages } from "@/lib/i18n/es/messages";
import { muse } from "@/lib/i18n/es/muse";
import { museComments } from "@/lib/i18n/es/museComments";
import { museControls } from "@/lib/i18n/es/museControls";
import { pages } from "@/lib/i18n/es/pages";
import { profile } from "@/lib/i18n/es/profile";
import { push } from "@/lib/i18n/es/push";
import { settings } from "@/lib/i18n/es/settings";
import { shared } from "@/lib/i18n/es/shared";
import { shell } from "@/lib/i18n/es/shell";
import { postUpload } from "@/lib/i18n/es/postUpload";
import { storyUpload } from "@/lib/i18n/es/storyUpload";
import { ui } from "@/lib/i18n/es/ui";
import { vocab } from "@/lib/i18n/es/vocab";

// The language's conventions are described at the top of common.ts.
export const es: Dictionary = {
  shared,
  ui,
  messages,
  shell,
  feed,
  pages,
  profile,
  settings,
  invite,
  advertise,
  circles,
  collab,
  muse,
  museComments,
  museControls,
  live,
  calls,
  vocab,
  push,
  gifts,
  challenges,
  circleQuest,
  lostInTranslation,
  games,
  circleShare,
  collabShare,
  commentTools,
  storyUpload,
  postUpload,
  appLinks,
  ...account,
};
