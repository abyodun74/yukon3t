import { postingErrors, postingRetrying, postingWaiting } from "@/lib/i18n/en/common";
/**
 * The Story composer's photo/video errors that need more than feed.stories.upload.errors has: each failure on a
 * phone gets its own sentence (story-upload-modal.tsx; share-target-gate.tsx uses frameFailed too). Mounted by
 * StoryUploadTextProvider in the root layout, since the composer opens from Home, a profile and the share sheet.
 */
export const storyUploadEn = {
  retrying: postingRetrying,
  waiting: postingWaiting,
  frameFailed:
    "This video couldn't be prepared on this device, so it can't be posted yet. Tap to try again, or save it to Photos or Files and pick it from there.",
  imageUnreadable: "This photo couldn't be opened on this device. Try a screenshot of it, or a JPEG or PNG copy.",
  unsupportedFile: "That file isn't a photo or video we can post. Use a JPEG, PNG, WebP or HEIC photo, or an MP4 or MOV video.",
  fileReadFailed: "Couldn't read that file. Pick it again.",
  failedItem: "Couldn't upload this one: {message}",
  /** Text mode: a list of text stories shared in one go, each its own Story. */
  addAnother: "Add another",
  slidesLabel: "Text stories to share",
  editSlide: "Edit story {index}",
  removeSlide: "Remove story {index}",
  slidesHint: "Each one is shared as its own story, in this order.",
  slidesFull: "You can add up to {max} text stories at a time.",
  shareTexts: "one: Share # story | other: Share # stories",
  postingOf: "Posting {current} of {total}…",
  textPartial: "{posted} of {total} shared. The rest are still here: {reason}",
  outbox: {
    label: "Posts waiting to send",
    kinds: { story: "Story", muse: "Muse", post: "Post", collab: "Collab post" },
    waitingOffline: "Will send when you're back online",
    backgroundSending: "Will keep sending in the background",
    waiting: "Waiting to send…",
    retryingSoon: "Couldn't send yet. Trying again soon…",
    uploading: "Uploading…",
    sending: "Posting…",
    failedTitle: "Couldn't post this",
    retry: "Retry",
    discard: "Discard",
    retryLabel: "Retry this {kind}",
    discardLabel: "Discard this {kind}",
    memoryOnly: "Saved on this screen only. It sends only while the app stays open.",
    memoryOnlyQuota: "This device is low on space, so this is kept only while the app stays open.",
    dropped: "A post that couldn't be sent for 7 days was removed.",
    dismiss: "Dismiss",
    offlineHint: "You're offline. Share saves it and sends it when you're back online.",
    limit: "Too many posts are waiting. Let some send first.",
    signedOut: "Sign in to post.",
    saved: "Saved. It will send when you're back online.",
    savedNow: "Saved. Sending it now.",
    /** Every code a queued post can end on: the posting failures, plus the server's refusals. */
    errors: {
      ...postingErrors,
      too_large: "That file is too large.",
      moderation: "That didn't pass our content guidelines.",
      invalid: "That couldn't be posted. Try picking the file(s) again.",
      frameFailed: "This video couldn't be prepared on this device. Pick it again.",
      device_check: "This post needs a security check. Discard it and post again from the composer.",
      other: "Something went wrong. Try again.",
    },
  },
};
