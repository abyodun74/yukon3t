import { serverUnreachable } from "@/lib/i18n/en/common";

/**
 * Settings (/settings and the pages under it). The pages are Server Components and read this with getDictionary();
 * their client components (the danger zone, the ringtone picker, the notifications toggle, the emoji style, the
 * Ambient controls) get it from SettingsTextProvider in the /settings layout. The password-change code screen and the
 * phone verification form reuse the account screens' wording for what is the same there.
 */
export const settingsEn = {
  title: "Settings",
  signedInAs: "Signed in as {email}",
  // {link} is where the link below it goes.
  editProfile: "Want to change your name, bio, photo, or interests? {link}.",
  editProfileLink: "Edit your profile",
  faq: "New to YuKon3t or looking for how something works? {link}.",
  faqLink: "Check the FAQ",
  passwordResetRequired: "For your security, please choose a new password",
  saved: "Settings updated.",
  errors: {
    username_taken: "That username is taken — try another.",
    current_password_invalid: "Current password is incorrect.",
    same_password: "That's your current password. For your security, choose a different one.",
    rate_limited: "Too many attempts — try again in a few minutes.",
    birthday_unavailable:
      "Birthday sharing is only for members aged 18 or over whose date of birth is on their account.",
    birth_date_invalid: "Choose your date of birth from the lists.",
    birth_date_underage: "You must be at least {age} years old to use YuKon3t.",
    birth_date_confirm: "Tick the box to confirm that your date of birth can't be changed later.",
    birth_date_already_set: "Your date of birth is already on your account and can't be changed.",
    demo_account: "This is an App Store review demo account, so this can't be done from it.",
    occasion_too_soon: "You've shared that kind of occasion in the last 30 days.",
    other: "Please check your inputs.",
  },
  saving: "Saving...",
  privacy: {
    heading: "Privacy",
    intro: "Controls what people who aren't connected to you can see.",
    postsVisibility: "Who can see your posts",
    public: "Anyone signed in",
    connectionsOnly: "Only my connections",
    discoverable: "Show my profile in Discover",
    allowStoryReposts: "Allow others to repost my Stories",
    allowStoryRepostsHint: "People who can see your Story can post a copy to their feed, Muse or a Circle, credited to you. The copy stays after your Story disappears. You can always repost your own.",
    allowMuseDownloads: "Allow others to download my Muses",
    allowMuseDownloadsHint: "People who can see your video Muses can save them with the yukon3t mark, or attach them when sharing from their device. A Muse with an added sound track can never be downloaded. You can always download your own.",
    save: "Save privacy settings",
    // Always shown, and worded the same, whether or not the account has a PIN or a hidden chat.
    hiddenChats: "Hidden chats",
  },
  // Settings -> Privacy, "Share my birthday" (updateBirthdaySharing, birthdaySettingsView in src/lib/birthdays.ts). On
  // by default; Turn off / Turn on switch it.
  birthday: {
    heading: "Birthday",
    statusOn: "Birthday sharing is on",
    statusOff: "Birthday sharing is off",
    audience: "Who is reminded",
    hint: "On by default, with your connections and members of your Circles. On your birthday they get one quiet reminder (no sound or vibration) at midnight in their own time zone, and can send you wishes as a message. Only the day and month are shared, never the year or your age. Blocked people never see it. You can turn it off at any time and back on later.",
    connections: "With my connections",
    circles: "With members of my Circles",
    both: "With my connections and members of my Circles (default)",
    save: "Save who is reminded",
    turnOff: "Turn off birthday sharing",
    offHint: "Nobody is reminded of your birthday. Changed your mind? Choose who to share it with and turn it back on.",
    turnOn: "Turn on birthday sharing",
    unavailable: "Your birthday is only shared once you're 18 or over; until then nobody is reminded. You can turn it off now if you prefer.",
    offUnavailable: "Nobody is reminded of your birthday. You can turn sharing back on once you're 18 or over.",
    noBirthDate: "Your date of birth isn't on your account yet, so nobody is reminded of your birthday. Add it below to start sharing. You can still turn sharing off now if you prefer.",
    offNoBirthDate: "Nobody is reminded of your birthday. To be able to turn sharing on, first add your date of birth below.",
    // "Add your date of birth" (setBirthDateOnce): only for an account with none on it, and only once.
    addBirthDate: {
      heading: "Add your date of birth",
      intro: "Your account doesn't have a date of birth yet. Birthday sharing needs one.",
      warning: "You can add it only once and it can't be changed afterwards, so check it carefully. Only the day and month are ever shown to others, never the year or your age.",
      label: "Date of birth",
      ageHint: "You must be at least {age} years old to use YuKon3t.",
      confirm: "I understand my date of birth can't be changed after I save it.",
      save: "Save my date of birth",
    },
  },
  // Settings -> Gifts (digital gifts, src/lib/gifts.ts): shown only while gifts are on for the account.
  gifts: {
    heading: "Gifts",
    marketplaceLink: "Open the gift marketplace",
    intro:
      "Choose who can send you gifts. If you're under 18, you only receive gifts from your connections, never in a live stream.",
    label: "Who can send me gifts",
    EVERYONE: "Everyone",
    CONNECTIONS: "My connections",
    NOBODY: "Nobody",
    save: "Save gift settings",
    occasionsHeading: "Occasions",
    occasionsIntro: "Occasions only change which gifts are suggested first to people sending you one. Nobody is ever notified.",
    anniversaryOptIn: "Our connection anniversary",
    anniversaryHint: "Suggest gifts on the anniversary of a connection, only when you and that person have both turned this on. Nobody else ever sees it.",
    cultureOccasions: "Culture occasion prompts",
    cultureHint: "Let public holidays of the country on your profile suggest Culture & Community gifts. Holiday reminders must be on too.",
    saveOccasions: "Save occasion settings",
    myOccasionsHeading: "My occasions",
    myOccasionsIntro: "Share something worth celebrating. For 7 days it shows as a reason in the gift picker of people who can send you gifts. Nobody is notified, and nothing else about it is stored.",
    myOccasionsLabel: "What are you celebrating?",
    declare: "Share",
    remove: "Remove",
    showing: "Showing this week",
    none: "Nothing shared right now.",
    limitNote: "One of each kind every 30 days.",
    occasionKinds: {
      GRADUATION: "Graduation",
      NEW_JOB: "New job",
      ACHIEVEMENT: "Achievement",
      MILESTONE: "Milestone",
    },
  },
  notifications: {
    heading: "Notifications",
    intro: "Get notified about calls, messages, connection requests, comments and likes even when YuKon3t is closed.",
    // Native app (push-notifications-toggle.tsx): the phone's own permission.
    nativeOn: "Notifications are on for this phone. To change their sound, or what shows on the lock screen, use your phone's settings.",
    nativeOff: "Notifications are off for this phone, so you only see them inside the app.",
    nativeDeniedAndroid:
      "Notifications are blocked for YuKon3t on this phone, so you only see them inside the app. To turn them on, open your phone's Settings → Apps → YuKon3t → Notifications and allow them.",
    nativeDeniedIos:
      "Notifications are blocked for YuKon3t on this iPhone, so you only see them inside the app. Tap Open Settings, then Notifications, and turn on Allow Notifications.",
    openSettings: "Open Settings",
    unsupported:
      "Not available in this browser. On iPhone, use the YuKon3t app, or add YuKon3t to your Home Screen (Share → Add to Home Screen) and open it from there.",
    denied: "Notifications are blocked for this site in your browser settings — enable them there to turn this on.",
    turnOff: "Turn off notifications",
    enable: "Enable notifications",
    newMembers: "New members",
    newMembersHint:
      "Let me know when someone new joins YuKon3t and shows up in Discover. Your phone gets at most one of these every 12 hours; the rest are grouped into one entry in your notifications.",
    holidays: "Public holidays",
    holidaysHint:
      "Remind me on the morning of public holidays and notable days in my country (the one on my profile), like Independence Day or Workers' Day. One quiet notification, with no sound.",
    games: "Game notifications",
    gamesHint:
      "Tell me when someone invites me to play a game (Four in a Row, Tic-Tac-Toe, Chess, Pool, Snooker, Word Tiles or Bowling) and when it's my turn. Turned off, games send no notifications and nothing to my phone; my games still work and the Games page still shows whose turn it is.",
    save: "Save",
  },
  language: {
    heading: "Language",
    body: "The whole app, the sign-in screens and the FAQ are available in these languages, and the notifications sent to your phone follow the one you choose here. The legal pages are in English.",
    autoTranslate: "Auto-translate posts, comments and messages into my language",
    autoTranslateHint: "Off: you'll see a Translate button under text written in another language. On: it's translated as it comes into view, and \"Show original\" is always one tap away. To translate, the text is sent to our AI provider (OpenAI). Secret chats are never translated.",
    autoTranslateUnavailable: "Translation is unavailable right now.",
    save: "Save",
  },
  emoji: {
    heading: "Emoji style",
    intro: "Choose how emoji look everywhere in the app — reactions, messages, and posts.",
    styles: {
      native: "Native",
      apple: "Apple (3D-style)",
      google: "Google",
      facebook: "Facebook (2.5D-style)",
      twitter: "Twitter/X",
    },
  },
  invite: {
    heading: "Invite friends",
    intro: "Send the app link straight to people in your phone's contacts who aren't on YuKon3t yet.",
  },
  blocked: {
    heading: "Blocked accounts",
    intro: "They can't message, call, or connect with you, and you won't see them in Discover.",
    deleted: "Deleted account",
  },
  calls: {
    heading: "Calls",
    intro: "Plays for both audio and video calls.",
    ringtone: "Ringtone",
    save: "Save ringtone",
    preview: "Preview",
    // The stored values (src/lib/ringtones.ts) never change.
    ringtones: {
      CLASSIC: "Classic Ring",
      CHIME: "Chime",
      DIGITAL: "Digital",
      MARIMBA: "Marimba",
      PULSE: "Pulse",
    },
  },
  signInMethod: {
    heading: "Sign-in method",
    withPassword: "You can sign in with your username and password, or the email link.",
    withoutPassword: "Add a username and password as an alternative to the email sign-in link.",
    username: "Username",
    usernameIs: "Username: {username}",
    currentPassword: "Current password",
    newPassword: "New password",
    password: "Password",
    signsOut: "Changing your password signs you out everywhere else.",
    update: "Update password",
    updating: "Updating...",
    set: "Set password",
    setting: "Setting...",
  },
  phone: {
    heading: "Phone verification",
    intro: "Optional — verifying a phone number raises your trust score.",
    verified: "Phone verified: {number}",
  },
  data: {
    heading: "Your data",
    stored:
      "Your posts, photos, videos, messages, Circles, and connections are stored on our servers, not on any one device — so signing in on a new phone or computer with this same email or username automatically brings all of it with you. Nothing to move or restore by hand.",
    exportIntro:
      "You can also export everything we have on you as JSON, any time, for free — a personal backup you keep outside YuKon3t.",
    export: "Export my data",
    exportLimited: "Too many exports recently — try again in a bit.",
    deactivateHeading: "Deactivate account",
    deactivateIntro:
      "Temporarily hides your profile and posts. Nothing is deleted — sign back in any time with your password or email link to reactivate.",
    deactivate: "Deactivate my account",
    deactivateConfirm: "Yes, deactivate",
    deleteHeading: "Delete account",
    deleteIntro:
      "Permanently deletes your profile, posts, messages, and Circles you own. This cannot be undone, and we never charge or gate this.",
    delete: "Delete my account",
    deleteConfirm: "Yes, permanently delete",
    cancel: "Cancel",
    // Confirming it's you before "Export my data" or "Delete account" (account-reauth-rules.ts).
    reauth: {
      passwordPrompt: "For your security, enter your password to continue.",
      passwordLabel: "Your password",
      codePrompt: "For your security, we'll email a 6-digit code to the address on your account.",
      sendCode: "Email me a code",
      sendAgain: "Send a new code",
      codeSent: "We emailed you a code. It expires in 10 minutes.",
      codeLabel: "6-digit code",
      exportConfirm: "Download my data",
      errors: {
        reauth_required: "Confirm it's you first.",
        wrong_password: "That password isn't right.",
        wrong_code: "That code isn't right. Check the email and try again.",
        code_expired: "That code has expired or was already used. Send a new one.",
        rate_limited: "Too many attempts. Try again later.",
        send_failed: "We couldn't send a code right now. Try again in a moment.",
      },
    },
  },
  // The code screen a password change from an unrecognized device goes through. Its title, its errors and its
  // resend wording are the sign-in code screen's (verifyDevice, common).
  verifyDevice: {
    usedBody: "This verification link has expired or was already used. Try changing your password again from Settings.",
    backToSettings: "Back to Settings",
    body: "For your security, enter the 6-digit code we just emailed you to finish changing your password.",
    submit: "Confirm password change",
    cancel: "Cancel",
  },
  // Settings → Data saver (data-saver-setting.tsx): a per-device preference, see src/lib/network-quality.ts.
  dataSaver: {
    heading: "Data saver",
    intro: "Uses less mobile data and keeps YuKon3t responsive on slow or patchy connections: feed videos wait for you to tap play, nearby Muse videos don't preload, the feed loads fewer posts at a time and session recording for analytics is skipped.",
    options: {
      auto: "Automatic",
      on: "On",
      off: "Off",
    },
    hints: {
      auto: "Turns on by itself when your connection is slow or your phone's data saver is on.",
      on: "Always on, on this device.",
      off: "Never on, even on a slow connection.",
    },
    status: {
      good: "Right now: your connection looks fine.",
      slow: "Right now: data saver is on.",
      offline: "Right now: you're offline.",
    },
    device: "This setting is saved on this device only.",
  },
  // Settings -> Suggested backgrounds (suggest-background-setting.tsx): a per-device preference.
  suggestBackgrounds: {
    heading: "Suggested backgrounds",
    intro: "When you write a text post or a text Story, YuKon3t can suggest a background color that fits it, or add one to a short post for you. It only looks at what you type, on your device, and you can always remove it.",
    label: "Suggest colored backgrounds for text posts",
    hintOn: "On: a short post for a happy occasion (a birthday, congratulations, love, thanks, a greeting) gets a background once you stop typing. Anything else gets a suggestion you can tap, and sensitive topics get none.",
    hintOff: "Off: no background is suggested or added for you.",
    device: "Saved on this device only.",
  },
  ambient: {
    heading: "Ambient",
    intro:
      "A handful of people you actually know, and casual moments instead of composed posts — early groundwork, no lock-screen widget yet.",
    manage: "Manage Inner Circle",
    page: {
      intro:
        "Ambient presence over performed posting — a handful of people you actually know, and casual moments instead of composed posts. There's no lock-screen widget, home-screen widget, or watch app for this yet (that needs real native development this page can't do on its own), but everything below works right now, inside the app, as the groundwork for one.",
      circleHeading: "Your Inner Circle",
      circleIntro:
        "Whoever's here is who your ambient feed (and a future widget) would show — not the same as who you subscribe to or follow.",
      momentHeading: "Share a moment",
      momentIntro:
        "One photo, an optional caption — visible only to people who have you in their Inner Circle, gone after 48 hours.",
      feedHeading: "Your ambient feed (preview)",
      feedIntro:
        "What you'd see ambiently from your Inner Circle — this is the same data /api/ambient/feed returns for a future widget, shown here since no widget exists yet.",
      widgetHeading: "For a future widget",
    },
    circle: {
      spots: "{count} of {max} spots used.",
      unnamed: "Unnamed",
      remove: "Remove",
      addFrom: "Add from your connections",
      add: "Add",
      empty: "Connect with a few people first — Inner Circle only works with real, accepted connections.",
      errors: {
        rate_limited: "Too many changes at once — wait a moment and try again.",
        not_connected: "You can only add someone you're connected with.",
        limit_reached: "Inner Circle is capped at {max} people — remove someone first.",
        other: "Something went wrong — try again.",
      },
    },
    moment: {
      choosePhoto: "Choose a photo",
      caption: "Add a caption (optional)",
      sharing: "Sharing…",
      active: "Your active moments — visible to anyone who has you in their Inner Circle, gone in 48 hours",
      delete: "Delete",
      errors: {
        type: "Use a JPEG, PNG, or WebP image.",
        not_configured: "Uploads aren't set up yet — check back soon.",
        network: serverUnreachable,
        upload: "Upload failed — try again.",
        invalid: "Couldn't read that upload — try again.",
        rate_limited: "Too many moments at once — wait a bit and try again.",
        too_large: "Image must be 25MB or smaller.",
        moderation: "That photo didn't pass our content guidelines and wasn't saved.",
        server_error: "Something went wrong saving that — try again.",
        other: "Something went wrong.",
      },
    },
    feed: {
      empty:
        "Nothing from your Inner Circle right now — moments show up here (and would show up on a future widget) for 48 hours after someone shares one.",
    },
    token: {
      heading: "Widget access token",
      intro:
        "There's no lock-screen widget or watch app built yet — this is only the credential one would need. Keep it private; anyone with it can read (not post) your Inner Circle's ambient moments.",
      activeSince: "Active since {when}",
      lastUsed: "last used {when}",
      copyNow: "Copy this now — it won't be shown again. Generating a new one revokes this one.",
      copy: "Copy",
      copied: "Copied",
      generate: "Generate token",
      generateNew: "Generate new token",
      revoke: "Revoke",
    },
  },
};
