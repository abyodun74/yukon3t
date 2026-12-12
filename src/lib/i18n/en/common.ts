// Sentences more than one area of the English dictionary uses.

export const captchaFailed =
  "The security check didn't finish. Tap “Verify you're human” again and wait for it to finish before you continue. On a slow connection this can take up to a minute.";
export const captchaUnavailable =
  "Our security check service isn't responding right now, so we can't continue. This isn't a problem with your phone or connection — please try again in a few minutes.";
export const phoneInvalid = "That number isn't valid for the selected country — check the country and the digits.";
export const emailPlaceholder = "you@example.com";

export const serverUnreachable = "Couldn't reach the server — check your connection and try again.";
export const newVersionAvailable = "A new version of the app is available — refresh the page to continue.";

// Why a Story, Muse, Collab, share-in or upload failed, by the code posting-outcome.ts / upload-errors.ts give it. Each
// composer spreads this into its own errors map (its own words for too_large, moderation... win). `network` is ONLY a
// true failure to reach the server; a timeout, a storage refusal, a stalled upload and an offline device each have their
// own sentence.
export const postingErrors = {
  network: serverUnreachable,
  stale_deployment: newVersionAvailable,
  timeout: "That took too long and was stopped. Try again.",
  server_error: "Something went wrong on our side. Try again in a moment. If it was already posted, it won't post twice.",
  unauthorized: "You're signed out. Sign in again, then try again.",
  forbidden: "This request was blocked as unsafe, so it didn't go through. Reload the app and try again. If it keeps happening, contact support.",
  offline: "You're offline. Reconnect, then try again.",
  upload_timeout: "The upload stalled and was stopped. Try again, ideally on a steadier connection.",
  storage_unavailable: "Our file storage didn't answer. Try again in a moment.",
  storage_rejected: "The upload was refused, so the file didn't go through. Pick it again and retry.",
  presign_failed: "Couldn't start the upload. Try again in a moment.",
  file_unreadable: "That photo or video can't be read on this device any more. Pick it again.",
  rate_limited: "You're doing that too fast. Wait a moment and try again.",
};

// Quiet status lines while a post is retried by itself (not errors).
export const postingRetrying = "Having trouble connecting. Trying again…";
export const postingWaiting = "Lots at once. Waiting a moment, then trying again…";
