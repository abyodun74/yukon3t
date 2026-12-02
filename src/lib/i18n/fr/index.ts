import type { Dictionary } from "@/lib/i18n/en";
import { account } from "@/lib/i18n/fr/account";
import { advertise } from "@/lib/i18n/fr/advertise";
import { appLinks } from "@/lib/i18n/fr/appLinks";
import { calls } from "@/lib/i18n/fr/calls";
import { challenges } from "@/lib/i18n/fr/challenges";
import { circleQuest } from "@/lib/i18n/fr/circleQuest";
import { lostInTranslation } from "@/lib/i18n/fr/lostInTranslation";
import { games } from "@/lib/i18n/fr/games";
import { circleShare } from "@/lib/i18n/fr/circleShare";
import { collabShare } from "@/lib/i18n/fr/collabShare";
import { circles } from "@/lib/i18n/fr/circles";
import { collab } from "@/lib/i18n/fr/collab";
import { commentTools } from "@/lib/i18n/fr/commentTools";
import { feed } from "@/lib/i18n/fr/feed";
import { gifts } from "@/lib/i18n/fr/gifts";
import { invite } from "@/lib/i18n/fr/invite";
import { live } from "@/lib/i18n/fr/live";
import { messages } from "@/lib/i18n/fr/messages";
import { muse } from "@/lib/i18n/fr/muse";
import { museComments } from "@/lib/i18n/fr/museComments";
import { museControls } from "@/lib/i18n/fr/museControls";
import { pages } from "@/lib/i18n/fr/pages";
import { profile } from "@/lib/i18n/fr/profile";
import { push } from "@/lib/i18n/fr/push";
import { settings } from "@/lib/i18n/fr/settings";
import { shared } from "@/lib/i18n/fr/shared";
import { shell } from "@/lib/i18n/fr/shell";
import { postUpload } from "@/lib/i18n/fr/postUpload";
import { storyUpload } from "@/lib/i18n/fr/storyUpload";
import { ui } from "@/lib/i18n/fr/ui";
import { vocab } from "@/lib/i18n/fr/vocab";

// The language's conventions are described at the top of common.ts.
export const fr: Dictionary = {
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
