import type { NotificationType } from "@/generated/prisma/client";

// Single source of truth for "what happened" copy — shared by the in-app
// notification list (notification-row.tsx) and the opt-in email sent by
// createNotification (src/lib/notify.ts), so the two never drift apart.
export const NOTIFICATION_VERB: Record<NotificationType, string> = {
  CONNECTION_REQUEST: "sent you a connection request",
  CONNECTION_ACCEPTED: "accepted your connection request",
  CONNECTION_POST: "shared a new post",
  POST_LIKE: "liked your post",
  POST_COMMENT: "commented on your post",
  MUSE_LIKE: "liked your Muse",
  MUSE_COMMENT: "commented on your Muse",
  MUSE_REPOST: "reshared your Muse",
  MUSE_SHARE: "shared your Muse",
  STORY_COMMENT: "commented on your story",
  STORY_LIKE: "liked your story",
  STORY_REPOST: "reposted your story",
  // Games hub Phase 3 (src/lib/games/matches-data.ts): a match invite, and a move in a shared match.
  GAME_MATCH_INVITE: "invited you to play a game",
  GAME_MATCH_TURN: "played their move in your game",
  // Word Tiles group games (src/lib/games/group-matches-data.ts): the game started (to the others / to the first player).
  GAME_MATCH_STARTED: "goes first in your new Word Tiles group game",
  GAME_MATCH_STARTED_YOU_FIRST: "started your Word Tiles group game: you go first",
  COMMENT_REPLY: "replied to your comment",
  POST_REPOST: "reposted your post",
  POST_SHARE: "shared your post",
  EVENT_RSVP: "is going to your event",
  CIRCLE_JOINED: "joined your Circle",
  CIRCLE_CREATED: "created a new Circle",
  EVENT_REMINDER: "An event you're attending is starting soon",
  CIRCLE_JOIN_REQUEST: "requested to join your Circle",
  CIRCLE_JOIN_APPROVED: "approved your request to join their Circle",
  MESSAGE: "sent you a message",
  GROUP_ADDED: "added you to a group chat",
  COLLAB_JOINED: "joined your collaboration",
  COLLAB_JOIN_REQUEST: "requested to join your collaboration",
  COLLAB_JOIN_APPROVED: "approved your request to join their collaboration",
  COLLAB_INVITE: "invited you to collaborate",
  COLLAB_INVITE_ACCEPTED: "accepted your invitation to collaborate",
  SUBSCRIPTION_POST: "posted something new",
  SUBSCRIPTION_STORY: "added a new story",
  SUBSCRIPTION_REPOST: "reposted something",
  SUBSCRIPTION_LIVE: "started a live stream",
  SUBSCRIPTION_RSVP: "is going to an event",
  SUBSCRIPTION_CIRCLE_JOINED: "joined a Circle",
  SUBSCRIPTION_CIRCLE_CREATED: "created a new Circle",
  SUBSCRIPTION_MUSE: "uploaded a new Muse",
  SUBSCRIPTION_COLLAB: "started a new collaboration",
  VOICE_CHANNEL_INVITE: "invited you to a voice channel",
  VOICE_CHANNEL_INVITE_ACCEPTED: "accepted your voice channel invite",
  MISSED_CALL: "called you",
  SCREENSHOT_TAKEN: "took a screenshot",
  // Legacy only: nothing creates a row of this type any more (the automatic
  // video reviews that did were removed). Kept so a notification
  // row from before that change still renders correctly. Every existing
  // row of this type already has Notification.message set with the
  // specific violation type(s), which notification-row.tsx prefers over
  // this generic fallback text.
  VIDEO_MODERATION_FAILED: "A video you posted was removed for violating our content guidelines",
  // Legacy only, like VIDEO_MODERATION_FAILED above: written by the removed
  // long-video review (moderate-long-videos cron) before 2026-12-07.
  VIDEO_FLAGGED_FOR_REVIEW: "A video you posted was flagged by our automated review and is on hold pending a closer look",
  // Sent to every admin, actor is whoever submitted it (see
  // submitAppFeedback in actions/review-prompt.ts) — Notification.message
  // always carries a truncated preview, which notification-row.tsx prefers
  // over this fallback, same convention as VIDEO_MODERATION_FAILED above.
  APP_FEEDBACK_SUBMITTED: "submitted app feedback",
  // Same plain verb as SUBSCRIPTION_LIVE — see CIRCLE_LIVE's own doc comment
  // on the NotificationType enum for what distinguishes the two. Doesn't
  // name the circle in the text, same convention every other circle-scoped
  // type here already follows (CIRCLE_JOINED, CIRCLE_JOIN_REQUEST, ...) —
  // hrefFor's link (straight to the stream) carries that context instead.
  CIRCLE_LIVE: "started a live stream",
  LIVE_STREAM_INVITE: "started a live stream with you",
  // A LiveStreamInvite (src/lib/live-stream-invites-server.ts): actor = the host or co-host who invited them.
  LIVE_STAGE_INVITE: "invited you to join them live on stage",
  COLLAB_SESSION_REMINDER: "A collaboration session you're part of is starting soon",
  // Same Notification.message-carries-the-detail convention as
  // VIDEO_FLAGGED_FOR_REVIEW above (notifyLiveRecordingPostFailed in
  // live-recording-post-notice.ts always sets it, naming the specific
  // reason) — this is only the fallback wording.
  LIVE_RECORDING_POST_FAILED: "A live stream recording you asked to be posted couldn't be posted",
  CIRCLE_INVITE: "invited you to join a Circle",
  CIRCLE_INVITE_ACCEPTED: "accepted your invitation to join the Circle",
  COLLAB_SESSION_STARTED: "started a live collaboration session",
  POLL_CREATED: "started a poll",
  POLL_SCHEDULED: "scheduled a time from a poll you voted in",
  EVENT_RSVP_NUDGE: "asked whether you're going to an event",
  EVENT_CANCELLED: "cancelled an event you're part of",
  EVENT_RESCHEDULED: "moved an event you're part of to a new time",
  EVENT_ANNOUNCEMENT: "posted an update about an event you're going to",
  NEW_MEMBER_JOINED: "just joined YuKon3t",
  BIRTHDAY_TODAY: "has a birthday today",
  BIRTHDAY_WISHES: "wished you a happy birthday",
  // System notice, sent once by the birthday-reminders cron to accounts the default-on change switched on.
  BIRTHDAY_SHARING_ON:
    "Your birthday (day and month only, never the year) is now shared with your connections and members of your Circles. You can turn this off in Settings.",
  // System notice from the holiday-reminders cron; its messageData (a "holiday" notice) names the day and the country.
  HOLIDAY_TODAY: "Today is a public holiday in your country",
  // deliverGiftPurchase (src/lib/gift-delivery.ts): to the recipient only, who is the one person told who sent it.
  GIFT_RECEIVED: "sent you a gift",
  // Gift Universe Phase B (actions/challenges.ts): to each declared winner, once. Never names the challenge or Circle.
  CHALLENGE_RESULT: "declared you a winner of a challenge",
};

// A reminder isn't "someone did something to you" — it's system-generated,
// so the usual "{actor} {verb}" phrasing doesn't apply; NOTIFICATION_VERB
// (or Notification.message) already returns a complete sentence for these.
export function notificationHasActor(type: NotificationType) {
  return (
    type !== "EVENT_REMINDER" &&
    type !== "VIDEO_MODERATION_FAILED" &&
    type !== "VIDEO_FLAGGED_FOR_REVIEW" &&
    type !== "COLLAB_SESSION_REMINDER" &&
    type !== "LIVE_RECORDING_POST_FAILED" &&
    type !== "BIRTHDAY_SHARING_ON" &&
    type !== "HOLIDAY_TODAY"
  );
}

/** The actor's name as a bell row shows it: their name, or the reader's word for an unknown name when it has none. */
export function actorDisplayName(name: string | null | undefined, unknownName: string): string {
  return name ?? unknownName;
}
