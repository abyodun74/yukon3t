import { decodeNotice } from "@/lib/notification-notice";
import { birthdayWishHref } from "@/lib/birthdays";
import { giftsHref } from "@/lib/gifts";
import { challengeResultHref } from "@/lib/challenges";
import { museCommentHref } from "@/lib/muse-comment-threads";
import { liveInviteHref } from "@/lib/live-stage";

// Where a notification leads when opened. Shared by the notification list
// (components/notification-row.tsx) and markReadByTarget
// (app/actions/notifications.ts), which uses it to work out which unread
// notifications a tapped push notification's URL corresponds to — a push
// payload carries only that URL, not a notification id.

export type NotificationData = {
  id: string;
  type:
    | "CONNECTION_REQUEST"
    | "CONNECTION_ACCEPTED"
    | "CONNECTION_POST"
    | "POST_LIKE"
    | "POST_COMMENT"
    | "STORY_COMMENT"
    | "STORY_LIKE"
    | "STORY_REPOST"
    | "MUSE_LIKE"
    | "MUSE_COMMENT"
    | "COMMENT_REPLY"
    | "POST_REPOST"
    | "POST_SHARE"
    | "MUSE_REPOST"
    | "MUSE_SHARE"
    | "EVENT_RSVP"
    | "CIRCLE_JOINED"
    | "CIRCLE_CREATED"
    | "EVENT_REMINDER"
    | "CIRCLE_JOIN_REQUEST"
    | "CIRCLE_JOIN_APPROVED"
    | "MESSAGE"
    | "GROUP_ADDED"
    | "COLLAB_JOINED"
    | "COLLAB_JOIN_REQUEST"
    | "COLLAB_JOIN_APPROVED"
    | "COLLAB_INVITE"
    | "COLLAB_INVITE_ACCEPTED"
    | "SUBSCRIPTION_POST"
    | "SUBSCRIPTION_STORY"
    | "SUBSCRIPTION_REPOST"
    | "SUBSCRIPTION_LIVE"
    | "SUBSCRIPTION_RSVP"
    | "SUBSCRIPTION_CIRCLE_JOINED"
    | "SUBSCRIPTION_CIRCLE_CREATED"
    | "SUBSCRIPTION_MUSE"
    | "SUBSCRIPTION_COLLAB"
    | "VOICE_CHANNEL_INVITE"
    | "VOICE_CHANNEL_INVITE_ACCEPTED"
    | "MISSED_CALL"
    | "SCREENSHOT_TAKEN"
    | "VIDEO_MODERATION_FAILED"
    | "VIDEO_FLAGGED_FOR_REVIEW"
    | "APP_FEEDBACK_SUBMITTED"
    | "CIRCLE_LIVE"
    | "LIVE_STREAM_INVITE"
    | "LIVE_STAGE_INVITE"
    | "COLLAB_SESSION_REMINDER"
    | "LIVE_RECORDING_POST_FAILED"
    | "CIRCLE_INVITE"
    | "CIRCLE_INVITE_ACCEPTED"
    | "COLLAB_SESSION_STARTED"
    | "POLL_CREATED"
    | "POLL_SCHEDULED"
    | "EVENT_RSVP_NUDGE"
    | "EVENT_CANCELLED"
    | "EVENT_RESCHEDULED"
    | "EVENT_ANNOUNCEMENT"
    | "NEW_MEMBER_JOINED"
    | "BIRTHDAY_TODAY"
    | "BIRTHDAY_WISHES"
    | "BIRTHDAY_SHARING_ON"
    | "HOLIDAY_TODAY"
    | "GIFT_RECEIVED"
    | "CHALLENGE_RESULT"
    | "GAME_MATCH_INVITE"
    | "GAME_MATCH_TURN"
    | "GAME_MATCH_STARTED"
    | "GAME_MATCH_STARTED_YOU_FIRST";
  // Who the notification is for: the owner of the story a STORY_COMMENT / story SCREENSHOT_TAKEN is about.
  recipientId: string;
  readAt: Date | null;
  createdAt: Date;
  actor: { id: string; name: string | null; avatarUrl?: string | null };
  message: string | null;
  // The same notice as data, worded at read time (notification-notice.ts). Optional: rows from before it existed.
  messageData?: string | null;
  postId: string | null;
  // `visibility` is optional so a caller that only needs links to public places can leave it out; without it a
  // CIRCLE_CREATED notice links to the Circle's page.
  circle: { slug: string; visibility?: string } | null;
  conversationId: string | null;
  collab: { id: string } | null;
  liveStreamId: string | null;
  channel: { slug: string } | null;
  museId: string | null;
  // A Muse comment / reply notice: the comment or reply it is about (opens the Muse's comments on that thread).
  // Optional: rows from before it existed, and every other type, have none.
  museCommentId?: string | null;
  storyId: string | null;
  // A shared Games hub match (GAME_MATCH_INVITE / GAME_MATCH_TURN / the two GAME_MATCH_STARTED types). Optional: every other type has none.
  gameMatchId?: string | null;
};

export function notificationHref(notification: NotificationData) {
  // A Games hub match invite or move: the hub, opened on that match (the push carries the same URL, gameMatchHref).
  if (
    notification.type === "GAME_MATCH_INVITE" ||
    notification.type === "GAME_MATCH_TURN" ||
    notification.type === "GAME_MATCH_STARTED" ||
    notification.type === "GAME_MATCH_STARTED_YOU_FIRST"
  ) {
    return notification.gameMatchId ? gameMatchHref(notification.gameMatchId) : "/games";
  }
  // Polls: the polls section of the Circle / collab page (PollSection is the #polls anchor and scrolls to it on
  // mount). Before the postId check: a POLL_SCHEDULED in a Circle carries the event post's id, and the poll card there
  // links to it. The push for POLL_SCHEDULED uses this same URL (notifyPollScheduled in actions/polls.ts).
  if (notification.type === "POLL_CREATED" || notification.type === "POLL_SCHEDULED") {
    if (notification.circle) return `/circles/${notification.circle.slug}#polls`;
    if (notification.collab) return `/collab/${notification.collab.id}#polls`;
  }
  // A Circle event's "haven't replied yet" nudge: the event post, where the RSVP button and its bring list are. Its
  // push uses this same URL (nudgeEventNonResponders in actions/circle-events.ts). Without a post (deleted since), the
  // Circle's upcoming events.
  // A cancelled / moved event: the post, which shows the change and its reason (cancelCircleEvent /
  // rescheduleCircleEvent push the same URL). An organizer update: the post, where it is pinned under "Organizer
  // updates" (postEventAnnouncement pushes the same URL).
  if (
    notification.type === "EVENT_RSVP_NUDGE" ||
    notification.type === "EVENT_CANCELLED" ||
    notification.type === "EVENT_RESCHEDULED" ||
    notification.type === "EVENT_ANNOUNCEMENT"
  ) {
    if (notification.postId) return `/post/${notification.postId}`;
    if (notification.circle) return `/circles/${notification.circle.slug}#events`;
  }
  // "<name> just joined YuKon3t" opens the new member's profile; once coalesced into a digest ("<name> and 3 others
  // just joined", a new_members notice) it opens Discover's newest people instead. The push uses the same URL
  // (newMemberHref in new-member-alerts.ts).
  if (notification.type === "NEW_MEMBER_JOINED") {
    return decodeNotice(notification.messageData)?.kind === "new_members"
      ? NEW_MEMBERS_DIGEST_HREF
      : `/u/${notification.actor.id}`;
  }
  // "<name> has a birthday today" opens the quick-wish sheet for them (the cron's push uses birthdayWishHref too).
  if (notification.type === "BIRTHDAY_TODAY") return birthdayWishHref(notification.actor.id);
  // "Your birthday is now shared": the birthday choice in Settings (the #birthdays anchor opens its section).
  if (notification.type === "BIRTHDAY_SHARING_ON") return BIRTHDAY_SETTINGS_HREF;
  // "Today is Independence Day in Nigeria": the Home feed (the holiday-reminders cron's push uses HOLIDAY_HREF too).
  if (notification.type === "HOLIDAY_TODAY") return HOLIDAY_HREF;
  // "<name> sent you a gift": the recipient's own Gifts area, where it is opened (deliverGiftPurchase pushes the same
  // URL). Before the conversationId check: a gift sent from a chat carries its chat, for the hidden-chat filter only.
  if (notification.type === "GIFT_RECEIVED") return giftsHref(notification.recipientId);
  // "<name> declared you a winner of a challenge": the Circle's Challenges section for a Circle challenge, else (a live
  // stream's, which ends) the winner's own Gifts area, where the Arena Champion badge arrived. Before the liveStreamId
  // check. The push carries the same URL (challengeResultHref, actions/challenges.ts).
  if (notification.type === "CHALLENGE_RESULT") {
    return challengeResultHref({ circleSlug: notification.circle?.slug ?? null, recipientId: notification.recipientId });
  }
  // The celebrant's combined wishes row: the latest wisher's chat while it is one wish, the inbox once several people
  // have written (a birthday_wishes notice). The first wish's push opens the same chat.
  if (notification.type === "BIRTHDAY_WISHES") {
    if (decodeNotice(notification.messageData)?.kind === "birthday_wishes" || !notification.conversationId) return "/messages";
    return `/messages/${notification.conversationId}`;
  }
  // Site admins' oversight notice about a new Circle. A PRIVATE Circle's page doesn't exist for a non-member, site
  // admins included (lib/circle-visibility.ts), so a private one opens the admin Circles list instead.
  if (notification.type === "CIRCLE_CREATED" && notification.circle?.visibility === "PRIVATE") return "/admin/circles";
  // A stage invite opens the stream marked as from an invite (its push uses the same URL, so a tap marks this row
  // read): a stale one shows "this invite is no longer available" there.
  if (notification.type === "LIVE_STAGE_INVITE" && notification.liveStreamId) return liveInviteHref(notification.liveStreamId);
  if (notification.liveStreamId) return `/live/${notification.liveStreamId}`;
  if (notification.postId) return `/post/${notification.postId}`;
  if (notification.channel && notification.circle) {
    return `/circles/${notification.circle.slug}?channel=${notification.channel.slug}`;
  }
  if (notification.circle) return `/circles/${notification.circle.slug}`;
  if (notification.collab) return `/collab/${notification.collab.id}`;
  if (notification.conversationId) return `/messages/${notification.conversationId}`;
  if (notification.type === "CONNECTION_REQUEST" || notification.type === "CONNECTION_ACCEPTED") {
    return "/connections";
  }
  // /muse/[id] is a permalink to one Muse (added alongside the Share/
  // Reshare feature — see muse-feed.tsx's shareMuse) that also continues
  // into the normal feed on further scroll; falls back to the plain /muse
  // feed on the off chance museId is somehow missing.
  // A comment or reply on a Muse (MUSE_COMMENT to its owner, COMMENT_REPLY to the person answered): the Muse with its
  // comments open on that thread (createMuseComment pushes the same URL). A post comment's COMMENT_REPLY carries a
  // postId and was handled above.
  if ((notification.type === "MUSE_COMMENT" || notification.type === "COMMENT_REPLY") && notification.museId && notification.museCommentId) {
    return museCommentHref(notification.museId, notification.museCommentId);
  }
  if (notification.type === "COMMENT_REPLY" && notification.museId) return `/muse/${notification.museId}`;
  // Someone reposted the reader's Story: the copy it became (a Feed / Circle copy carries a postId and was handled
  // above; a Muse copy opens that Muse). Never the Story itself, which has expired by the time many are read.
  if (notification.type === "STORY_REPOST") return notification.museId ? `/muse/${notification.museId}` : "/home";
  if (notification.type === "MUSE_LIKE" || notification.type === "MUSE_COMMENT" ||
      notification.type === "MUSE_REPOST" || notification.type === "MUSE_SHARE" ||
      notification.type === "SUBSCRIPTION_MUSE" || notification.type === "VIDEO_FLAGGED_FOR_REVIEW") {
    return notification.museId ? `/muse/${notification.museId}` : "/muse";
  }
  // Stories have no permalink route of their own: they live in the story ring on their author's profile, and
  // ?story=<id> makes ProfileStoryRing open the viewer straight at that one. The profile is the story's *owner's*:
  // the actor for SUBSCRIPTION_STORY (they posted it), the recipient for STORY_COMMENT and a story screenshot (someone
  // commented on / screenshotted the reader's own story). STORY_COMMENT used to open the commenter's profile, where
  // the story isn't, so the viewer never opened. An expired or deleted story just isn't in the ring, so the profile
  // opens without the viewer.
  if (
    notification.type === "SUBSCRIPTION_STORY" ||
    notification.type === "STORY_COMMENT" ||
    notification.type === "STORY_LIKE" ||
    (notification.type === "SCREENSHOT_TAKEN" && notification.storyId)
  ) {
    const ownerId = notification.type === "SUBSCRIPTION_STORY" ? notification.actor.id : notification.recipientId;
    return storyHref(ownerId, notification.storyId);
  }
  // The post it'd otherwise link to no longer exists (removed by the
  // moderation review that triggered this) — nothing more specific to
  // send the reader to than their own profile/feed.
  if (notification.type === "VIDEO_MODERATION_FAILED") return "/home";
  // Admin-only queue — see /admin/feedback and submitAppFeedback in
  // actions/review-prompt.ts.
  if (notification.type === "APP_FEEDBACK_SUBMITTED") return "/admin/feedback";
  return `/u/${notification.actor.id}`;
}

/** Where a shared Games hub match opens: the hub with that match on the board (app/games/page.tsx reads `match`). */
export function gameMatchHref(matchId: string) {
  return `/games?match=${matchId}`;
}

/** A story's place in the app: its owner's profile, with the story viewer opened at it (see notificationHref). */
export function storyHref(ownerId: string, storyId: string | null | undefined) {
  return storyId ? `/u/${ownerId}?story=${storyId}` : `/u/${ownerId}`;
}

/** Where a coalesced NEW_MEMBER_JOINED digest leads: Discover, newest people first. */
export const NEW_MEMBERS_DIGEST_HREF = "/discover?sort=recent";

/** Where the one-time "your birthday is now shared" notice (BIRTHDAY_SHARING_ON) leads: Settings -> Privacy -> Birthday. */
export const BIRTHDAY_SETTINGS_HREF = "/settings#birthdays";

/** Where a public-holiday reminder (HOLIDAY_TODAY) leads, from the bell and from its push alike: the Home feed. */
export const HOLIDAY_HREF = "/home";
