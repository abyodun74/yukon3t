// English, and the shape every other language is typed against: a key missing in es/, fr/, pt/ or ar/ is a compile
// error. One module per area, and each area's module is what its provider's hook defaults to (src/components/
// ui-text.tsx), so a client component imports its own area's file, never this index. Placeholders are `{name}`,
// filled by format() in locales.ts.

import { accountEn } from "@/lib/i18n/en/account";
import { advertiseEn } from "@/lib/i18n/en/advertise";
import { appLinksEn } from "@/lib/i18n/en/appLinks";
import { callsEn } from "@/lib/i18n/en/calls";
import { challengesEn } from "@/lib/i18n/en/challenges";
import { circleQuestEn } from "@/lib/i18n/en/circleQuest";
import { lostInTranslationEn } from "@/lib/i18n/en/lostInTranslation";
import { gamesEn } from "@/lib/i18n/en/games";
import { circleShareEn } from "@/lib/i18n/en/circleShare";
import { circlesEn } from "@/lib/i18n/en/circles";
import { collabShareEn } from "@/lib/i18n/en/collabShare";
import { collabEn } from "@/lib/i18n/en/collab";
import { commentToolsEn } from "@/lib/i18n/en/commentTools";
import { feedEn } from "@/lib/i18n/en/feed";
import { giftsEn } from "@/lib/i18n/en/gifts";
import { inviteEn } from "@/lib/i18n/en/invite";
import { liveEn } from "@/lib/i18n/en/live";
import { messagesEn } from "@/lib/i18n/en/messages";
import { museEn } from "@/lib/i18n/en/muse";
import { museCommentsEn } from "@/lib/i18n/en/museComments";
import { museControlsEn } from "@/lib/i18n/en/museControls";
import { pagesEn } from "@/lib/i18n/en/pages";
import { profileEn } from "@/lib/i18n/en/profile";
import { pushEn } from "@/lib/i18n/en/push";
import { settingsEn } from "@/lib/i18n/en/settings";
import { sharedEn } from "@/lib/i18n/en/shared";
import { shellEn } from "@/lib/i18n/en/shell";
import { postUploadEn } from "@/lib/i18n/en/postUpload";
import { storyUploadEn } from "@/lib/i18n/en/storyUpload";
import { uiEn } from "@/lib/i18n/en/ui";
import { vocabEn } from "@/lib/i18n/en/vocab";

export {
  accountEn,
  advertiseEn,
  appLinksEn,
  callsEn,
  challengesEn,
  circleQuestEn,
  lostInTranslationEn,
  gamesEn,
  circleShareEn,
  circlesEn,
  collabEn,
  collabShareEn,
  commentToolsEn,
  feedEn,
  giftsEn,
  inviteEn,
  liveEn,
  messagesEn,
  museEn,
  museCommentsEn,
  museControlsEn,
  pagesEn,
  profileEn,
  pushEn,
  settingsEn,
  sharedEn,
  shellEn,
  storyUploadEn,
  postUploadEn,
  uiEn,
  vocabEn,
};

export const en = {
  shared: sharedEn,
  ui: uiEn,
  messages: messagesEn,
  shell: shellEn,
  feed: feedEn,
  pages: pagesEn,
  profile: profileEn,
  settings: settingsEn,
  invite: inviteEn,
  advertise: advertiseEn,
  circles: circlesEn,
  collab: collabEn,
  muse: museEn,
  museComments: museCommentsEn,
  museControls: museControlsEn,
  live: liveEn,
  calls: callsEn,
  vocab: vocabEn,
  push: pushEn,
  gifts: giftsEn,
  challenges: challengesEn,
  circleQuest: circleQuestEn,
  lostInTranslation: lostInTranslationEn,
  games: gamesEn,
  circleShare: circleShareEn,
  collabShare: collabShareEn,
  commentTools: commentToolsEn,
  storyUpload: storyUploadEn,
  postUpload: postUploadEn,
  appLinks: appLinksEn,
  ...accountEn,
};

export type Dictionary = typeof en;
