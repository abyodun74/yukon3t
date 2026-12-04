// What the server writes for someone who isn't looking at the app: web push and native (FCM, VoIP) notification text.
// Worded in the recipient's stored language (User.locale) by src/lib/push-text.ts; never sent to a browser. A body
// under an `activity` title is read after the sender's name, which is the notification's title.

export const pushEn = {
  someone: "Someone",
  // What a caller whose chat the recipient has hidden is called (HIDDEN_CALLER_NAME is this English one).
  privateCall: "Private call",
  // The only text a recipient hiding a chat gets for anything in it (hiddenPushPayload). Its title is always "YuKon3t".
  hiddenBody: "You have a new notification",
  message: {
    title: "New message",
    photo: "Sent a photo",
    video: "Sent a video",
    gif: "Sent a GIF",
    voice: "Sent a voice note",
    // Text that can't be shown (a secret chat, or anything that looks encrypted). Never says why.
    unreadable: "New message",
  },
  storyReply: { title: "Story reply", body: "Replied to your story: {text}" },
  call: {
    incomingVideo: "Incoming video call",
    incomingVoice: "Incoming voice call",
    calling: "{name} is calling you",
    callingPrivate: "Private call is calling you",
    missedTitle: "Missed call",
    missed: "{name} called you",
  },
  // Kept identical to NOTIFICATION_VERB (src/lib/notification-text.ts) in English by a test.
  activity: {
    CONNECTION_REQUEST: "sent you a connection request",
    CONNECTION_ACCEPTED: "accepted your connection request",
    POST_LIKE: "liked your post",
    POST_COMMENT: "commented on your post",
    COMMENT_REPLY: "replied to your comment",
    MUSE_LIKE: "liked your Muse",
    STORY_LIKE: "liked your story",
    STORY_REPOST: "reposted your story",
    MUSE_COMMENT: "commented on your Muse",
    MUSE_REPOST: "reshared your Muse",
    MUSE_SHARE: "shared your Muse",
    SCREENSHOT_TAKEN: "took a screenshot",
    LIVE_STREAM_INVITE: "started a live stream with you",
    LIVE_STAGE_INVITE: "invited you to join them live on stage",
    CIRCLE_INVITE: "invited you to join a Circle",
    CIRCLE_JOINED: "joined your Circle",
    CIRCLE_INVITE_ACCEPTED: "accepted your invitation to join the Circle",
    COLLAB_SESSION_STARTED: "started a live collaboration session",
    POLL_SCHEDULED: "scheduled a time from a poll you voted in",
    EVENT_RSVP_NUDGE: "asked whether you're going to an event",
    EVENT_CANCELLED: "cancelled an event you're part of",
    EVENT_RESCHEDULED: "moved an event you're part of to a new time",
    EVENT_ANNOUNCEMENT: "posted an update about an event you're going to",
    NEW_MEMBER_JOINED: "just joined YuKon3t",
    BIRTHDAY_TODAY: "has a birthday today",
    BIRTHDAY_WISHES: "wished you a happy birthday",
    GIFT_RECEIVED: "sent you a gift",
    GAME_MATCH_INVITE: "invited you to play a game",
    GAME_MATCH_TURN: "played their move in your game",
    GAME_MATCH_STARTED: "goes first in your new Word Tiles group game",
    GAME_MATCH_STARTED_YOU_FIRST: "started your Word Tiles group game: you go first",
    CHALLENGE_RESULT: "declared you a winner of a challenge",
  },
  // The birthday-reminders cron's one push for a recipient with several birthdays on the same day (birthdayPush).
  birthday: {
    title: "Birthdays today",
    severalOne: "{name} and 1 other person have birthdays today",
    severalMany: "{name} and {count} others have birthdays today",
  },
  // The holiday-reminders cron's push when a day has several holidays (holidayPush); one holiday is its name over the
  // bell row's "Today is ... in ..." sentence.
  holiday: {
    title: "Holidays today",
    several: "Today in {country}: {holidays}",
  },
  // Extra lines under EVENT_CANCELLED / EVENT_RESCHEDULED (eventChangePushBody). The time is in UTC, said by its zone name.
  eventChange: {
    newTime: "New time: {when}",
    reason: "Reason: {reason}",
  },
  reminders: {
    eventTitle: "Your event",
    collabTitle: "Your collaboration",
    eventStartingSoon: "Starting soon",
    eventStartingSoonAt: "Starting soon at {location}",
    collabStartingSoon: "Starting soon",
  },
  // "Notify users on older builds" on /admin/system (actions/app-version.ts). Sent only by the owner, never automatically.
  appUpdate: {
    title: "Update available",
    body: "A new version of YuKon3t is ready. Update the app for the latest fixes and features.",
  },
  videoReviewTitle: "Video pending review",
  recordingFailedTitle: "Recording not posted",
  // The quiet correction that replaces a live stage invite's push on the device (src/lib/push-replace.ts).
  liveInviteRecall: {
    title: "Live invite",
    cancelled: "This invite was cancelled",
    expired: "This invite has expired",
    ended: "The live has ended",
  },
};
