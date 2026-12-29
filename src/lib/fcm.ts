import type { App } from "firebase-admin/app";
import { getMessaging, type AndroidConfig, type ApnsConfig } from "firebase-admin/messaging";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getFirebaseAdminApp, isFirebaseAdminConfigured } from "@/lib/firebase-admin";
import { groupByLocale, perLocale, storedLocale, type Localized } from "@/lib/push-text";
import { SILENT_CALL_APNS, incomingCallData, missedCallApns, missedCallData } from "@/lib/call-push-data";
import { quietAndroidConfig, quietApnsConfig } from "@/lib/quiet-push";
import { replaceableFcmConfig } from "@/lib/push-replace";
import { alertAndroidConfig, alertApnsConfig } from "@/lib/alert-push";
import { logFcmFailures, logPushError } from "@/lib/push-failure-log";

// The recipient's language comes back with their tokens (one query, see push-text.ts).
const TOKEN_SELECT = { id: true, token: true, user: { select: { locale: true } } } as const;
type Token = { id: string; token: string; user: { locale: string | null } };

const isFcmConfigured = isFirebaseAdminConfigured();

const app: App | undefined = isFcmConfigured ? getFirebaseAdminApp() : undefined;

type IncomingCallPayload = {
  callId: string;
  // The caller as the ring shows them, in the callee's language (ringCallerName in push-text.ts).
  callerName: Localized<string>;
  callType: "AUDIO" | "VIDEO";
  // Absolute, short-lived https link to the caller's thumbnail for the Android ring's large icon, or null for no
  // picture (none set, or announced as "Private call"). See call-avatar-server.ts.
  callerAvatarUrl?: string | null;
  // The ring offers Message (decline with a quick reply): a 1:1 ring that isn't a "Private call" (offersQuickReply).
  canReply?: boolean;
};

/**
 * Sends a data-only FCM message (not a "notification" payload) to every
 * device registered for a user — the native Android app's own
 * CallMessagingService (android/app/src/main/java/com/yukon3t/app/) decides
 * how to display it, using a proper call-style notification channel
 * (system ringtone, full-screen intent over the lock screen via
 * CallForegroundService) instead of a generic auto-displayed one, which is
 * the whole reason FCM exists here alongside the Web Push path in push.ts —
 * this is also what lets an incoming call still ring while the phone is
 * asleep/Doze-throttled, when incoming-call-listener.tsx's own JS polling
 * would otherwise be frozen.
 * Best-effort, same as sendPushToUser — a send failure should never break
 * the call action that triggered it. No-op until the Firebase project env
 * vars above are set.
 */
async function sendFcmDataToUser(
  userId: string,
  localizedData: Localized<Record<string, string>>,
  // The iOS half (see the apns field below). Defaults to a silent background push.
  localizedApns: Localized<ApnsConfig> = SILENT_CALL_APNS,
) {
  if (!isFcmConfigured || !app) return;
  const dataFor = perLocale(localizedData);

  const tokens: Token[] = await prisma.fcmToken.findMany({ where: { userId }, select: TOKEN_SELECT });
  if (tokens.length === 0) return;
  // Every token here is the same person's, so one language.
  const locale = storedLocale(tokens[0].user.locale);
  const data = dataFor(locale);

  // Genuinely best-effort, matching sendPushToUser's contract: callers like
  // startCall/endCall must not fail (or, for
  // startCall, roll back an otherwise-successful action) just because FCM
  // had a transient outage.
  let response;
  try {
    response = await getMessaging(app).sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      data,
      android: {
        // Delivered immediately, bypassing Doze/App Standby batching — a call
        // notification arriving minutes late defeats the point.
        priority: "high",
      },
      // iOS's counterpart to the android block above. Android ignores it and
      // reads only the data fields; iOS has no native code for these messages,
      // so this block alone decides what an iPhone does with one: nothing
      // visible for incoming_call/call_cancelled (SILENT_CALL_APNS; the ring
      // and its cancellation are the VoIP/CallKit path's job, apns-voip.ts),
      // a visible alert for missed_call (missedCallApns). Same message, one
      // send, so it doesn't depend on FcmToken.platform (null on old rows).
      apns: perLocale(localizedApns)(locale),
    });
  } catch (err) {
    logPushError("fcm", "data", err);
    return;
  }
  logFcmFailures("data", response);

  const staleTokenIds: string[] = [];
  response.responses.forEach((r, i) => {
    // "not-registered" = the app was uninstalled or the token otherwise
    // expired on Google's side — stop sending to it. Any other failure (a
    // transient outage) is left alone rather than deleting a possibly-still-
    // valid token.
    if (!r.success && r.error?.code === "messaging/registration-token-not-registered") {
      staleTokenIds.push(tokens[i].id);
    }
  });
  if (staleTokenIds.length > 0) {
    await prisma.fcmToken.deleteMany({ where: { id: { in: staleTokenIds } } }).catch(() => {});
  }
}

export async function sendFcmCallToUser(userId: string, payload: IncomingCallPayload) {
  const callerName = perLocale(payload.callerName);
  await sendFcmDataToUser(userId, (locale) =>
    incomingCallData({
      callId: payload.callId,
      callerName: callerName(locale),
      callType: payload.callType,
      callerAvatarUrl: payload.callerAvatarUrl,
      canReply: payload.canReply,
    }),
  );
}

/**
 * Clears a ringing call's native notification — without this, a caller
 * hanging up before the callee answers would leave the callee's phone
 * showing (and possibly still ringing) a call that no longer exists, with
 * no way for the native side to know to stop on its own.
 */
export async function sendFcmCallCancelToUser(userId: string, callId: string) {
  await sendFcmDataToUser(userId, { type: "call_cancelled", callId });
}

/**
 * Distinct from call_cancelled above: that one only clears the ringing
 * notification, this one leaves a "Missed call from X" notification behind
 * — same data-message path, handled by CallMessagingService.java on the
 * Android side, and shown by iOS itself from the message's alert
 * (missedCallApns: `alert` is the title/body in the recipient's language).
 * `url` is where tapping it leads (the bell row's href); Android builds
 * before that field was read just open the app.
 */
export async function sendFcmMissedCallToUser(
  userId: string,
  call: {
    callId: string;
    callerId: string;
    callerName: Localized<string>;
    alert: Localized<{ title: string; body: string }>;
    url: string;
  },
) {
  const nameFor = perLocale(call.callerName);
  const alertFor = perLocale(call.alert);
  await sendFcmDataToUser(
    userId,
    (locale) => missedCallData({ callId: call.callId, callerName: nameFor(locale), url: call.url }),
    (locale) => missedCallApns({ callerId: call.callerId, ...alertFor(locale) }),
  );
}

/**
 * Sends a real FCM **notification** payload (unlike sendFcmDataToUser's
 * data-only messages for calls) for ordinary social activity — likes,
 * comments, connection requests, etc. Android auto-displays this in the
 * system tray whenever the app is backgrounded or killed, with no native
 * code involved. While the app is foregrounded Firebase hands it to
 * CallMessagingService instead, which (from Android build 32 / 1.29) posts
 * the same heads-up notification itself (AlertNotifications.java: same
 * channel, same tag, same tap); older builds only update the in-app bell.
 * Best-effort, same contract as sendFcmDataToUser/sendPushToUser.
 * `replaceKey`: a later push with the same key replaces this one on the device instead of stacking (Android drawer tag,
 * iOS apns-collapse-id; src/lib/push-replace.ts); `quiet` sends it without sound or vibration.
 */
export async function sendFcmActivityToUser(
  userId: string,
  localizedPayload: Localized<ActivityPayload>,
  options: { replaceKey?: string; quiet?: boolean } = {},
) {
  if (!isFcmConfigured || !app) return;

  const tokens: Token[] = await prisma.fcmToken.findMany({ where: { userId }, select: TOKEN_SELECT });
  if (tokens.length === 0) return;
  // Every token here is the same person's, so one language.
  const payload = perLocale(localizedPayload)(storedLocale(tokens[0].user.locale));

  try {
    const response = await getMessaging(app).sendEachForMulticast({
      tokens: tokens.map((t) => t.token),
      notification: { title: payload.title, body: payload.body },
      data: { type: payload.type, ...(payload.url ? { url: payload.url } : {}) },
      ...(options.replaceKey
        ? replaceableFcmConfig(options.replaceKey, { quiet: options.quiet })
        : options.quiet
          ? { android: quietAndroidConfig(), apns: quietApnsConfig() }
          : { android: alertAndroidConfig(), apns: alertApnsConfig() }),
    });
    logFcmFailures("activity", response);
  } catch (err) {
    logPushError("fcm", "activity", err);
    // Best-effort — a push failure should never break the action that triggered it.
  }
}

// FCM's own hard cap per sendEachForMulticast call — a token list larger
// than this must be chunked, unlike every other function in this file
// (which only ever sends to one user's handful of devices at a time).
const FCM_MULTICAST_CHUNK_SIZE = 500;

/**
 * Pushes a real notification to every device registered across every
 * user — used only by createAnnouncement (actions/announcements.ts) for a
 * genuine "announce to all users" broadcast, not per-user activity like
 * sendFcmActivityToUser above. Chunked at FCM's own multicast limit; each
 * chunk's stale ("not-registered") tokens are pruned the same way
 * sendFcmDataToUser already does for a single user's tokens. Best-effort —
 * a push failure must never block the announcement itself from being
 * created/visible via the in-app WhatsNewBell.
 */
export async function broadcastFcmAnnouncement(localizedPayload: Localized<{ title: string; body: string }>) {
  if (!isFcmConfigured || !app) return;

  // One query for every device and its owner's language; then one chunked multicast per language, each worded once
  // (the announcement's version in that language, else English: announcementPushPayload). Never a query per user.
  let tokens: Token[];
  try {
    tokens = await prisma.fcmToken.findMany({ select: TOKEN_SELECT });
  } catch (err) {
    console.error("[fcm] token lookup failed", err);
    return;
  }
  if (tokens.length === 0) return;

  const payloadFor = perLocale(localizedPayload);
  for (const [locale, group] of groupByLocale(tokens, (token) => token.user.locale)) {
    const payload = payloadFor(locale);
    await sendFcmNotificationToTokens(app, group, {
      notification: { title: payload.title, body: payload.body },
      data: { type: "ANNOUNCEMENT", url: "/whats-new" },
    });
  }
}

/**
 * sendFcmActivityToUser for many recipients at once (a group message's
 * fan-out — see afterMessageSent in actions/messages.ts): one token query
 * for all of them instead of one per recipient, sent with the same payload
 * shape through the announcement broadcast's chunked multicast. Best-effort
 * and never throws, including when the query itself fails.
 * `quiet`: shown without sound or vibration (Android's quiet channel, iOS
 * "passive"; see quiet-push.ts). Only the midnight birthday reminder.
 */
export async function sendFcmActivityToUsers(
  userIds: string[],
  localizedPayload: Localized<ActivityPayload>,
  options: { quiet?: boolean } = {},
) {
  if (!isFcmConfigured || !app || userIds.length === 0) return;

  let tokens: Token[];
  try {
    tokens = await prisma.fcmToken.findMany({
      where: { userId: { in: userIds } },
      select: TOKEN_SELECT,
    });
  } catch (err) {
    console.error("[fcm] token lookup failed", err);
    return;
  }
  if (tokens.length === 0) return;

  // One multicast per language among the recipients' devices, each worded once.
  const payloadFor = perLocale(localizedPayload);
  for (const [locale, group] of groupByLocale(tokens, (token) => token.user.locale)) {
    const payload = payloadFor(locale);
    await sendFcmNotificationToTokens(app, group, {
      notification: { title: payload.title, body: payload.body },
      data: { type: payload.type, ...(payload.url ? { url: payload.url } : {}) },
      ...(options.quiet ? { android: quietAndroidConfig(), apns: quietApnsConfig() } : {}),
    });
  }
}

type ActivityPayload = { title: string; body: string; type: string; url?: string };

/** Whether FCM can send at all (the Firebase admin env vars are set). */
export function canSendFcm(): boolean {
  return Boolean(isFcmConfigured && app);
}

/**
 * A notification to every device matching `where` — only the admin's "Notify users on older builds" on
 * /admin/system (actions/app-version.ts), with the filter from olderBuildTokenWhere. Worded per recipient language
 * and sent through the same chunked multicast as the announcement broadcast. Returns how many devices it was sent to
 * (0 when FCM isn't configured or the lookup failed). Never throws.
 */
export async function sendFcmNoticeToTokens(
  where: Prisma.FcmTokenWhereInput,
  localizedPayload: Localized<ActivityPayload>,
): Promise<number> {
  if (!isFcmConfigured || !app) return 0;

  let tokens: Token[];
  try {
    tokens = await prisma.fcmToken.findMany({ where, select: TOKEN_SELECT });
  } catch (err) {
    console.error("[fcm] token lookup failed", err);
    return 0;
  }

  const payloadFor = perLocale(localizedPayload);
  for (const [locale, group] of groupByLocale(tokens, (token) => token.user.locale)) {
    const payload = payloadFor(locale);
    await sendFcmNotificationToTokens(app, group, {
      notification: { title: payload.title, body: payload.body },
      data: { type: payload.type, ...(payload.url ? { url: payload.url } : {}) },
    });
  }
  return tokens.length;
}


async function sendFcmNotificationToTokens(
  app: App,
  tokens: { id: string; token: string }[],
  message: {
    notification: { title: string; body: string };
    data: Record<string, string>;
    // Default to a normal notification (heads-up channel + sound, alert-push.ts); quiet-push.ts's blocks for a quiet one.
    android?: AndroidConfig;
    apns?: ApnsConfig;
  },
) {
  for (let i = 0; i < tokens.length; i += FCM_MULTICAST_CHUNK_SIZE) {
    const chunk = tokens.slice(i, i + FCM_MULTICAST_CHUNK_SIZE);
    try {
      const response = await getMessaging(app).sendEachForMulticast({
        tokens: chunk.map((t) => t.token),
        notification: message.notification,
        data: message.data,
        android: message.android ?? alertAndroidConfig(),
        apns: message.apns ?? alertApnsConfig(),
      });
      logFcmFailures("multicast", response);
      const staleTokenIds: string[] = [];
      response.responses.forEach((r, idx) => {
        if (!r.success && r.error?.code === "messaging/registration-token-not-registered") {
          staleTokenIds.push(chunk[idx].id);
        }
      });
      if (staleTokenIds.length > 0) {
        await prisma.fcmToken.deleteMany({ where: { id: { in: staleTokenIds } } }).catch(() => {});
      }
    } catch (err) {
      logPushError("fcm", "multicast", err);
      // Best-effort — one failed chunk shouldn't stop the rest from sending.
    }
  }
}
