import webpush from "web-push";
import { prisma } from "@/lib/prisma";
import { perLocale, storedLocale, type Localized } from "@/lib/push-text";
import { logPushError } from "@/lib/push-failure-log";

// `silent`: shown without sound or vibration (public/sw.js passes it to showNotification). Only the birthday-reminders
// cron's reminder sets it.
// `tag`: a later push with the same tag replaces this notification instead of stacking (public/sw.js shows it with
// `renotify: false`); see src/lib/push-replace.ts.
type PushPayload = { title: string; body: string; url?: string; silent?: boolean; tag?: string };

// What every per-user send reads of a subscription: where to send, and the recipient's language to word it in (one
// query for both, see push-text.ts).
const SUBSCRIPTION_SELECT = {
  id: true,
  endpoint: true,
  p256dh: true,
  auth: true,
  user: { select: { locale: true } },
} as const;

type Subscription = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user?: { locale: string | null };
};

const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

const isPushConfigured = !!vapidPublicKey && !!vapidPrivateKey;

if (isPushConfigured) {
  // The VAPID "subject" is just a contact identifier for push services to
  // reach out to if this key pair is misbehaving — it must be exactly
  // "https:" or "mailto:", so it can't be NEXT_PUBLIC_APP_URL directly
  // (that's "http://localhost:3000" in local dev, which webpush rejects).
  webpush.setVapidDetails("mailto:support@yukon3t.com", vapidPublicKey!, vapidPrivateKey!);
}

/**
 * Best-effort — a push failure should never break the call/message action
 * that triggered it. Self-generated VAPID keys (no third-party account
 * needed), so this is a no-op until the env vars above are set, same
 * pattern as isCallingConfigured() for Daily.co.
 */
// Bounds how many web-push sends run concurrently — an unbounded
// Promise.all across every subscription in the app (unlike every other
// caller here, which only ever pushes to one user's handful of devices)
// risks a burst large enough to trip rate limits on the push services
// themselves, or spike this serverless function's own resource use.
const BROADCAST_BATCH_SIZE = 50;

/**
 * Pushes a real notification to every browser subscribed across every
 * user — used only by createAnnouncement (actions/announcements.ts) for a
 * genuine "announce to all users" broadcast, the web-push counterpart to
 * fcm.ts's broadcastFcmAnnouncement. Batched rather than one unbounded
 * Promise.all, for the same reason. Best-effort — a push failure must
 * never block the announcement itself from being created/visible via the
 * in-app WhatsNewBell.
 */
export async function broadcastPushAnnouncement(payload: Localized<PushPayload>) {
  if (!isPushConfigured) return;

  // One query for every subscription and its owner's language; sendPushToSubscriptions words the payload once per
  // language (the announcement's version in that language, else English). Never a query per user.
  let subscriptions;
  try {
    subscriptions = await prisma.pushSubscription.findMany({ select: SUBSCRIPTION_SELECT });
  } catch (err) {
    console.error("[push] subscription lookup failed", err);
    return;
  }
  await sendPushToSubscriptions(subscriptions, payload);
}

/**
 * sendPushToUser for many recipients at once (a group message's fan-out —
 * see afterMessageSent in actions/messages.ts): one subscription query for
 * all of them instead of one per recipient, and the same bounded batches as
 * the announcement broadcast instead of an unbounded Promise.all. Best-
 * effort and never throws, including when the query itself fails.
 */
export async function sendPushToUsers(userIds: string[], payload: Localized<PushPayload>) {
  if (!isPushConfigured || userIds.length === 0) return;

  let subscriptions;
  try {
    subscriptions = await prisma.pushSubscription.findMany({
      where: { userId: { in: userIds } },
      select: SUBSCRIPTION_SELECT,
    });
  } catch (err) {
    console.error("[push] subscription lookup failed", err);
    return;
  }
  await sendPushToSubscriptions(subscriptions, payload);
}

async function sendPushToSubscriptions(subscriptions: Subscription[], payload: Localized<PushPayload>) {
  // One JSON body per language among these subscriptions, not one per subscription.
  const payloadFor = perLocale(payload);
  const bodyFor = perLocale((locale) => JSON.stringify(payloadFor(locale)));
  for (let i = 0; i < subscriptions.length; i += BROADCAST_BATCH_SIZE) {
    const batch = subscriptions.slice(i, i + BROADCAST_BATCH_SIZE);
    await Promise.all(
      batch.map(async (sub) => {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            bodyFor(storedLocale(sub.user?.locale)),
          );
        } catch (err) {
          const statusCode = (err as { statusCode?: number } | null)?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          } else {
            logPushError("push", "web", err);
          }
        }
      }),
    );
  }
}

export async function sendPushToUser(userId: string, payload: Localized<PushPayload>) {
  if (!isPushConfigured) return;

  // Inside its own try/catch, like the sends below: a pool timeout here
  // used to throw out of the calling action after its real write had
  // already been committed.
  let subscriptions;
  try {
    subscriptions = await prisma.pushSubscription.findMany({ where: { userId }, select: SUBSCRIPTION_SELECT });
  } catch (err) {
    console.error("[push] subscription lookup failed", err);
    return;
  }
  if (subscriptions.length === 0) return;
  // Every subscription here is the same person's, so one language.
  const body = JSON.stringify(perLocale(payload)(storedLocale(subscriptions[0].user?.locale)));

  await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body,
        );
      } catch (err) {
        // 404/410 = the browser/device unsubscribed or the subscription
        // expired — stop trying to push to it. Any other error (a
        // transient outage) is left alone rather than deleting a
        // possibly-still-valid subscription.
        const statusCode = (err as { statusCode?: number } | null)?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
        } else {
          logPushError("push", "web", err);
        }
      }
    }),
  );
}
