package com.yukon3t.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps the process alive and Doze-exempt while a call is ringing, so the
 * ring isn't silently delayed/killed if the phone is asleep — foreground
 * services with a declared type get their own Doze/App Standby exemption.
 * Owns the actual incoming-call notification (full-screen intent + Decline/
 * Message/Accept actions) since a foreground service must post one anyway;
 * started through IncomingRing when an "incoming_call" push arrives while the
 * app is out of sight (or the app is left while the call still rings),
 * stopped on decline/cancel/timeout, or when the app's own ring card takes
 * over — see stopRinging(), IncomingRingState and the no-answer timeout below.
 *
 * Also covers the full duration of an accepted/joined call, not just the
 * ringing window: CallForegroundPlugin.startActiveCall()/stopActiveCall()
 * (called from src/lib/call-session.tsx on session start/end) drives a
 * second, separate notification ("Call in progress") so the process stays
 * Doze-exempt while the user backgrounds the app or navigates elsewhere
 * inside it mid-call — the WebView/Daily call itself keeps running either
 * way, this only stops Android from deprioritizing/killing the process out
 * from under it.
 */
public class CallForegroundService extends Service {

    // Only used for the two Log.e calls below (unexpected failures) — kept
    // deliberately sparse. The app-wide-crash fix means a failure here now
    // degrades silently instead of crashing, which is safer but would
    // otherwise leave a real regression completely unobservable.
    private static final String TAG = "YuKon3tCall";

    private static final String CHANNEL_ID = "incoming_calls";
    private static final String ACTIVE_CALL_CHANNEL_ID = "active_call";
    private static final String MISSED_CALL_CHANNEL_ID = "missed_calls";
    private static final int FOREGROUND_NOTIFICATION_ID = 9001;
    private static final int ACTIVE_CALL_NOTIFICATION_ID = 9002;
    // Safety net: if nobody answers or declines, stop ringing natively
    // rather than holding the foreground service/wake indefinitely. The
    // in-app call UI (call-button.tsx) treats an unanswered call similarly
    // on its own timeline; this just bounds the native side.
    private static final long RING_TIMEOUT_MS = IncomingRingState.RING_WINDOW_MS;

    private static final String ACTION_START_RINGING = "com.yukon3t.app.action.START_RINGING";
    private static final String ACTION_STOP_RINGING = "com.yukon3t.app.action.STOP_RINGING";
    private static final String ACTION_START_ACTIVE_CALL = "com.yukon3t.app.action.START_ACTIVE_CALL";
    private static final String ACTION_STOP_ACTIVE_CALL = "com.yukon3t.app.action.STOP_ACTIVE_CALL";
    private static final String EXTRA_CALL_ID = "callId";
    private static final String EXTRA_CALLER_NAME = "callerName";
    private static final String EXTRA_LABEL = "label";
    private static final String EXTRA_IS_VIDEO = "isVideo";
    private static final String EXTRA_CAN_REPLY = "canReply";
    private static final String EXTRA_RING_MS = "ringMs";

    // Which of the two notifications (they're mutually exclusive in
    // practice — a call is either ringing or answered, never both) is
    // currently holding this service in the foreground, so stopRinging()
    // and stopActiveCall() each only ever tear down their own.
    private enum Mode {
        NONE,
        RINGING,
        ACTIVE_CALL,
    }

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable timeoutRunnable = this::onRingTimedOut;
    private MediaPlayer ringtonePlayer;
    private String activeCallId;
    private Mode mode = Mode.NONE;

    // What the caller's picture (CallAvatarLoader, which finishes at some
    // unknown later moment) may still be added to. Guarded by
    // NOTIFICATION_LOCK, which every path that posts or cancels a call
    // notification by call id also takes — CallMessagingService's
    // call_cancelled handling runs on the FCM thread, not the main thread —
    // so a late picture can never re-post a notification that was just
    // cancelled, or overwrite a "Missed call" one posted under the same id.
    private static final Object NOTIFICATION_LOCK = new Object();
    private static String ringingCallId;
    // The call whose "Missed call" notification is up under notificationId(callId): a call_cancelled that FCM delivers
    // after the missed_call (they are separate messages, order not guaranteed) must not take it away.
    private static String missedCallId;
    private static String ringingCallerName;
    private static boolean ringingIsVideo;
    private static boolean ringingCanReply;
    private static String activeCallKey;
    private static String activeLabel;
    private static boolean activeIsVideo;

    /**
     * Only IncomingRing calls this: it decides whether the native ring is the ring UI right now. `ringMs`: how long it
     * may sound, what is left of the call's ring window (IncomingRingState.ringRemainingMs).
     */
    static void startRinging(
        Context context,
        String callId,
        String callerName,
        boolean isVideo,
        boolean canReply,
        long ringMs
    ) {
        Intent intent = new Intent(context, CallForegroundService.class)
            .setAction(ACTION_START_RINGING)
            .putExtra(EXTRA_CALL_ID, callId)
            .putExtra(EXTRA_CALLER_NAME, callerName)
            .putExtra(EXTRA_IS_VIDEO, isVideo)
            .putExtra(EXTRA_CAN_REPLY, canReply)
            .putExtra(EXTRA_RING_MS, ringMs);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stopRinging(Context context, String callId) {
        Intent intent = new Intent(context, CallForegroundService.class)
            .setAction(ACTION_STOP_RINGING)
            .putExtra(EXTRA_CALL_ID, callId);
        context.startService(intent);
    }

    /** Called by CallForegroundPlugin.startActiveCall() once a call/live-stream
     * session actually joins (see call-session.tsx's startSession) — distinct
     * from startRinging(), which only covers the pre-answer ring. */
    public static void startActiveCall(Context context, String callId, String label, boolean isVideo) {
        Intent intent = new Intent(context, CallForegroundService.class)
            .setAction(ACTION_START_ACTIVE_CALL)
            .putExtra(EXTRA_CALL_ID, callId)
            .putExtra(EXTRA_LABEL, label)
            .putExtra(EXTRA_IS_VIDEO, isVideo);
        ContextCompat.startForegroundService(context, intent);
    }

    public static void stopActiveCall(Context context) {
        Intent intent = new Intent(context, CallForegroundService.class).setAction(ACTION_STOP_ACTIVE_CALL);
        context.startService(intent);
    }

    static int notificationId(String callId) {
        return callId.hashCode();
    }

    /**
     * Removes the ringing notification posted under this call's own id
     * (call_cancelled, or Accept/Decline tapped) and stops a late caller
     * picture from bringing it back. Safe from any thread.
     */
    static void cancelRingingNotification(Context context, String callId) {
        synchronized (NOTIFICATION_LOCK) {
            if (callId.equals(ringingCallId)) ringingCallId = null;
            // Already replaced by this call's "Missed call" notification (same id): leave that one up.
            if (callId.equals(missedCallId)) return;
            NotificationManagerCompat.from(context).cancel(notificationId(callId));
        }
    }

    /**
     * Posted directly via NotificationManagerCompat rather than going through
     * the foreground-service start/stop machinery above — unlike ringing/
     * active-call, a missed call isn't an ongoing state that needs to keep
     * the process Doze-exempt, it's a one-shot "here's what you missed"
     * notification, same as a real phone app. Reuses the ringing
     * notification's id (notificationId(callId)) so if that's somehow still
     * showing for this call, this replaces it instead of stacking.
     *
     * A tap opens `url` — the same in-app page as the bell's missed-call row
     * (the caller's profile, sent by src/lib/missed-call.ts) — via
     * yukon3t://open?path=..., which the web layer picks up as the launch URL
     * (app was killed) or an appUrlOpen event (app running), see
     * notificationDeepLinkPath in src/lib/push-target.ts. Without a usable
     * url it just opens the app.
     */
    static void showMissedCallNotification(Context context, String callId, String callerName, String url) {
        ensureMissedCallChannel(context);

        Intent viewIntent;
        if (url != null && url.startsWith("/") && !url.startsWith("//") && url.length() <= 500) {
            Uri link = new Uri.Builder()
                .scheme("yukon3t")
                .authority("open")
                .appendQueryParameter("path", url)
                // Makes each notification's link distinct, so the web layer
                // can tell a new tap from the same launch URL seen again
                // after a reload (claimLaunchUrl).
                .appendQueryParameter("n", callId)
                .build();
            // Signed: MainActivity drops the data of any yukon3t:// link
            // that doesn't carry this app's own token (DeepLinkGuard).
            viewIntent = DeepLinkGuard.sign(context, new Intent(Intent.ACTION_VIEW, link, context, MainActivity.class));
        } else {
            viewIntent = new Intent(context, MainActivity.class);
        }
        viewIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            context,
            notificationId(callId),
            viewIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, MISSED_CALL_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle("Missed call")
            .setContentText(callerName + " called you")
            .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);
        // The picture fetched while this call rang, if any (none for a
        // "Private call": the server never sends one).
        Bitmap avatar = CallAvatarLoader.cached(callId);
        if (avatar != null) builder.setLargeIcon(avatar);

        synchronized (NOTIFICATION_LOCK) {
            if (callId.equals(ringingCallId)) ringingCallId = null;
            missedCallId = callId;
            NotificationManagerCompat.from(context).notify(notificationId(callId), builder.build());
        }
    }

    /**
     * CallAvatarLoader has the caller's picture for `callId` (main thread).
     * Adds it to that call's notification if the call is still ringing or
     * in progress; otherwise it only stays cached for a later "Missed call".
     */
    static void onCallerAvatarReady(Context context, String callId) {
        Bitmap avatar = CallAvatarLoader.cached(callId);
        if (avatar == null) return;
        try {
            synchronized (NOTIFICATION_LOCK) {
                NotificationManagerCompat manager = NotificationManagerCompat.from(context);
                if (callId.equals(ringingCallId)) {
                    Notification updated = buildRingingNotification(
                        context, callId, ringingCallerName, ringingIsVideo, ringingCanReply, avatar, true
                    );
                    manager.notify(FOREGROUND_NOTIFICATION_ID, updated);
                    manager.notify(notificationId(callId), updated);
                } else if (activeCallKey != null && activeCallKey.equals(activeCallKeyFor(callId))) {
                    manager.notify(
                        ACTIVE_CALL_NOTIFICATION_ID,
                        buildActiveCallNotification(context, activeLabel, activeIsVideo, avatar)
                    );
                }
            }
        } catch (Throwable t) {
            // Best-effort decoration: the call notification itself stays as it was.
            Log.e(TAG, "adding the caller picture failed", t);
        }
    }

    /** call-session.tsx keys a 1:1 call's session `call:<callId>` (call-button.tsx / incoming-call-listener.tsx). */
    private static String activeCallKeyFor(String callId) {
        return "call:" + callId;
    }

    @Nullable
    private static Bitmap avatarForActiveKey(@Nullable String key) {
        if (key == null || !key.startsWith("call:")) return null;
        return CallAvatarLoader.cached(key.substring("call:".length()));
    }

    private static void ensureMissedCallChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(MISSED_CALL_CHANNEL_ID) != null) return;

        // Default importance with the channel's normal notification sound —
        // unlike the ringing channel, this shouldn't play the loud ringtone,
        // the call is already over.
        NotificationChannel channel = new NotificationChannel(
            MISSED_CALL_CHANNEL_ID,
            "Missed calls",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Shown when a voice or video call you didn't answer ends");
        manager.createNotificationChannel(channel);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Last-resort safety net: an uncaught exception anywhere below
        // crashes the whole app process, not just this service — Android
        // version upgrades have repeatedly tightened foreground-service/
        // notification enforcement (stricter startForeground() timing and
        // type-matching checks, SecurityExceptions for previously-tolerated
        // patterns) in ways that only surface at runtime on the newer OS, not
        // at compile/lint time. Ringing is best-effort in the first place —
        // the in-app call UI (call-button.tsx) already has its own
        // JS-side handling of an incoming call, so failing to show this
        // native notification should degrade the ring, not kill the app.
        try {
            return handleStartCommand(intent);
        } catch (Throwable t) {
            Log.e(TAG, "onStartCommand threw — degrading instead of crashing", t);
            stopSelfCleanly();
            return START_NOT_STICKY;
        }
    }

    private int handleStartCommand(Intent intent) {
        if (intent == null) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        String callId = intent.getStringExtra(EXTRA_CALL_ID);

        if (ACTION_STOP_RINGING.equals(action)) {
            // Ignore a stale cancel for a call we've already moved past
            // (e.g. a second ring started before this stop was processed),
            // and don't clobber an active-call notification that's since
            // taken over this same service instance.
            if (mode == Mode.RINGING && (activeCallId == null || activeCallId.equals(callId))) {
                stopSelfCleanly();
            } else if (mode == Mode.NONE) {
                // Started only to deliver this stop (nothing was ringing): don't stay running idle.
                stopSelf();
            }
            return START_NOT_STICKY;
        }

        if (ACTION_STOP_ACTIVE_CALL.equals(action)) {
            if (mode == Mode.ACTIVE_CALL) {
                stopSelfCleanly();
            } else if (mode == Mode.NONE) {
                stopSelf();
            }
            // The call is over: no later notification needs its picture.
            CallAvatarLoader.clear();
            return START_NOT_STICKY;
        }

        if (ACTION_START_ACTIVE_CALL.equals(action)) {
            // A call answered from inside the app supersedes any ringing
            // notification for the same call — clear it before switching
            // modes rather than leaving a stale "Incoming call" notif
            // sitting alongside "Call in progress".
            stopRingtone();
            handler.removeCallbacks(timeoutRunnable);
            mode = Mode.ACTIVE_CALL;
            activeCallId = callId;
            // The ring for the call being joined is over: never raised again when the app is left.
            if (callId != null && callId.startsWith("call:")) {
                IncomingRing.resolved(callId.substring("call:".length()));
            }
            String label = intent.getStringExtra(EXTRA_LABEL);
            boolean isVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, false);
            synchronized (NOTIFICATION_LOCK) {
                // Switching the foreground notification only removes the
                // FOREGROUND_NOTIFICATION_ID copy of the ring: the copy posted
                // under the call's own id (ongoing, full-screen intent) used to
                // stay up after an in-app Accept. Cancelled for the call that
                // was ringing and for the one being joined (callId here is the
                // session key, "call:<id>" for a 1:1 call).
                NotificationManagerCompat manager = NotificationManagerCompat.from(this);
                if (ringingCallId != null) manager.cancel(notificationId(ringingCallId));
                if (callId != null && callId.startsWith("call:")) {
                    manager.cancel(notificationId(callId.substring("call:".length())));
                }
                ringingCallId = null;
                activeCallKey = callId;
                activeLabel = label != null ? label : "Call";
                activeIsVideo = isVideo;
            }
            showActiveCallNotification(label != null ? label : "Call", isVideo, avatarForActiveKey(callId));
            return START_NOT_STICKY;
        }

        if (callId == null) {
            stopSelfCleanly();
            return START_NOT_STICKY;
        }

        mode = Mode.RINGING;
        activeCallId = callId;
        String callerName = intent.getStringExtra(EXTRA_CALLER_NAME);
        boolean isVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, false);
        boolean canReply = intent.getBooleanExtra(EXTRA_CAN_REPLY, false);
        String shownName = callerName != null ? callerName : "Someone";
        synchronized (NOTIFICATION_LOCK) {
            ringingCallId = callId;
            ringingCallerName = shownName;
            ringingIsVideo = isVideo;
            ringingCanReply = canReply;
            activeCallKey = null;
        }
        showRingingNotification(callId, shownName, isVideo, canReply);
        startRingtone();

        // What is left of this call's ring window (a ring raised late stops when the call's window does), never more
        // than RING_TIMEOUT_MS; older senders without the extra get the full window.
        long ringMs = intent.getLongExtra(EXTRA_RING_MS, RING_TIMEOUT_MS);
        ringMs = Math.max(1_000L, Math.min(ringMs, RING_TIMEOUT_MS));
        handler.removeCallbacks(timeoutRunnable);
        handler.postDelayed(timeoutRunnable, ringMs);

        return START_NOT_STICKY;
    }

    private void showRingingNotification(String callId, String callerName, boolean isVideo, boolean canReply) {
        ensureChannel();

        // No picture yet on a first ring: CallAvatarLoader adds it in place
        // once downloaded (onCallerAvatarReady), so the ring is never held up
        // waiting for the network.
        Notification notification = buildRingingNotification(
            this, callId, callerName, isVideo, canReply, CallAvatarLoader.cached(callId), false
        );

        startForegroundSafely(FOREGROUND_NOTIFICATION_ID, notification);
        // Also posted under its own (callId-derived) id so MainActivity's
        // deep-link handler and CallMessagingService's cancel-on-
        // call_cancelled path can target this specific call's notification
        // directly.
        synchronized (NOTIFICATION_LOCK) {
            if (callId.equals(ringingCallId)) {
                NotificationManagerCompat.from(this).notify(notificationId(callId), notification);
            }
        }
    }

    /**
     * The ringing notification: Decline, Message (only when `canReply`: a 1:1
     * ring that isn't a "Private call", the in-app card's rule) and Accept,
     * the same three actions as the in-app ring card. Message opens the app on
     * the card's quick-reply panel (action=reply) and leaves the call ringing
     * until a reply is picked. `avatar` (the caller's circular picture, or
     * null) becomes the large icon. `isUpdate` marks a re-post of the same
     * call's notification to add the picture: setOnlyAlertOnce keeps that
     * re-post silent (no second sound/vibration/heads-up), the ringtone loop
     * carries on as it was.
     */
    private static Notification buildRingingNotification(
        Context context,
        String callId,
        String callerName,
        boolean isVideo,
        boolean canReply,
        @Nullable Bitmap avatar,
        boolean isUpdate
    ) {
        Context app = context.getApplicationContext();
        Intent viewIntent = new Intent(
            Intent.ACTION_VIEW,
            Uri.parse("yukon3t://call?callId=" + Uri.encode(callId)),
            app,
            MainActivity.class
        );
        DeepLinkGuard.sign(app, viewIntent);
        viewIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            app,
            notificationId(callId),
            viewIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent acceptIntent = actionIntent(app, callId, "accept");
        PendingIntent declineIntent = actionIntent(app, callId, "decline");

        NotificationCompat.Builder builder = new NotificationCompat.Builder(app, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(isVideo ? "Incoming video call" : "Incoming call")
            .setContentText(callerName + " is calling you")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(isUpdate)
            .setContentIntent(contentIntent)
            .setFullScreenIntent(contentIntent, true)
            .addAction(0, "Decline", declineIntent);
        if (canReply) builder.addAction(0, "Message", actionIntent(app, callId, "reply"));
        builder.addAction(0, "Accept", acceptIntent);
        if (avatar != null) builder.setLargeIcon(avatar);
        return builder.build();
    }

    /**
     * startForeground() with a foreground service type is where Android has
     * repeatedly tightened runtime enforcement release over release —
     * mismatched/unsupported type checks, timing checks, and
     * ForegroundServiceStartNotAllowedException (API 31+) can all throw here
     * in ways that weren't previously enforced, on OS versions newer than
     * whatever this was last verified against. If that happens, still post
     * the notification (via NotificationManagerCompat, in the two call sites
     * above/below) rather than crash the whole app — the ring/call-in-progress
     * alert only loses its Doze/App-Standby exemption, it doesn't disappear.
     */
    private void startForegroundSafely(int id, Notification notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL);
            } else {
                startForeground(id, notification);
            }
        } catch (Throwable t) {
            Log.e(TAG, "startForeground threw for id=" + id + " — falling back to a plain notification", t);
            NotificationManagerCompat.from(this).notify(id, notification);
        }
    }

    private void showActiveCallNotification(String label, boolean isVideo, @Nullable Bitmap avatar) {
        ensureActiveCallChannel();
        startForegroundSafely(ACTIVE_CALL_NOTIFICATION_ID, buildActiveCallNotification(this, label, isVideo, avatar));
    }

    /**
     * "Call in progress". `avatar` is the other person's picture when this
     * phone fetched it while the same call rang (the callee side); the
     * caller's own outgoing call has none, as the ring push is what carries
     * the picture.
     */
    private static Notification buildActiveCallNotification(
        Context context,
        String label,
        boolean isVideo,
        @Nullable Bitmap avatar
    ) {
        Context app = context.getApplicationContext();
        // Plain "bring the app to the foreground" tap target — unlike the
        // ringing notification, there's no specific deep-link payload to
        // carry (the call is already joined; call-session.tsx/
        // global-call-frame.tsx already hold the live session state).
        Intent viewIntent = new Intent(app, MainActivity.class);
        viewIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            app,
            ACTIVE_CALL_NOTIFICATION_ID,
            viewIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(app, ACTIVE_CALL_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_notify)
            .setContentTitle(isVideo ? "Video call in progress" : "Call in progress")
            .setContentText(label)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setContentIntent(contentIntent);
        if (avatar != null) builder.setLargeIcon(avatar);
        return builder.build();
    }

    private void ensureActiveCallChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(ACTIVE_CALL_CHANNEL_ID) != null) return;

        // Low importance, no sound/vibration — unlike the ringing channel,
        // this notification isn't announcing anything new, it's just the
        // mandatory "ongoing foreground service" indicator, so it shouldn't
        // interrupt the call itself with any sound of its own.
        NotificationChannel channel = new NotificationChannel(
            ACTIVE_CALL_CHANNEL_ID,
            "Ongoing call",
            NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("Shown while a voice or video call is in progress, so it can keep running in the background");
        manager.createNotificationChannel(channel);
    }

    /**
     * Launches MainActivity directly with the accept/decline/reply deep link,
     * rather than routing through a BroadcastReceiver that then calls
     * context.startActivity() itself (the previous CallActionReceiver
     * design). That indirection is a known-flaky pattern on Android:
     * launching an Activity from inside a BroadcastReceiver's onReceive
     * relies on a background-activity-launch exemption carrying over
     * through the extra hop, and on-device testing (this device, Samsung/
     * Android 16) showed it intermittently doing nothing at all — no
     * exception, no log, the tap simply didn't open the app. A notification
     * action's PendingIntent.getActivity() is the same first-class,
     * always-allowed launch path as tapping the notification body (which
     * already worked reliably), so this removes the flaky step instead of
     * working around it. MainActivity.onCreate/onNewIntent now does the
     * immediate stop-ringing/cancel-notification work CallActionReceiver
     * used to do, so behavior is otherwise unchanged.
     */
    private static PendingIntent actionIntent(Context context, String callId, String action) {
        Uri uri = Uri.parse("yukon3t://call?callId=" + Uri.encode(callId) + "&action=" + action);
        Intent intent = DeepLinkGuard.sign(context, new Intent(Intent.ACTION_VIEW, uri, context, MainActivity.class));
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int requestCode = (callId + action).hashCode();
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;

        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Incoming calls",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setDescription("Ringing notifications for incoming voice and video calls");
        channel.enableVibration(true);
        channel.setBypassDnd(false);
        AudioAttributes audioAttributes = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
        channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), audioAttributes);
        manager.createNotificationChannel(channel);
    }

    private void startRingtone() {
        stopRingtone();
        try {
            Uri ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            // Some OEM ROMs/profiles return null here (no default ringtone
            // set) — setDataSource(context, null) throws an unchecked
            // NullPointerException, not IOException/IllegalStateException,
            // so this was previously uncaught and would crash the service.
            if (ringtoneUri == null) return;
            MediaPlayer player = new MediaPlayer();
            player.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build()
            );
            player.setDataSource(this, ringtoneUri);
            player.setLooping(true);
            player.prepare();
            player.start();
            ringtonePlayer = player;
        } catch (Exception e) {
            // Best-effort — the notification's own channel sound (set in
            // ensureChannel) still plays once even if this loop fails to
            // start, so a ring is never fully silent. Catches broadly
            // (not just IOException/IllegalStateException) since MediaPlayer
            // can also throw SecurityException/IllegalArgumentException
            // depending on OEM/Android version.
            Log.e(TAG, "startRingtone failed, falling back to the channel's own sound", e);
            ringtonePlayer = null;
        }
    }

    private void stopRingtone() {
        if (ringtonePlayer == null) return;
        try {
            if (ringtonePlayer.isPlaying()) ringtonePlayer.stop();
        } catch (IllegalStateException ignored) {
            // Already stopped/released.
        }
        ringtonePlayer.release();
        ringtonePlayer = null;
    }

    /**
     * Nobody answered within the ring window. Besides the foreground copy (removed with the service), the copy posted
     * under the call's own id (ongoing, with Decline / Message / Accept) goes too: it used to stay until a
     * call_cancelled or missed_call push arrived, and with the phone offline it stayed for good. A "Missed call"
     * notification already posted under that id is left alone (cancelRingingNotification).
     */
    private void onRingTimedOut() {
        if (mode == Mode.RINGING && activeCallId != null) {
            String callId = activeCallId;
            cancelRingingNotification(this, callId);
            IncomingRing.resolved(callId);
        }
        stopSelfCleanly();
    }

    private void stopSelfCleanly() {
        handler.removeCallbacks(timeoutRunnable);
        stopRingtone();
        synchronized (NOTIFICATION_LOCK) {
            ringingCallId = null;
            activeCallKey = null;
        }
        activeCallId = null;
        mode = Mode.NONE;
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(timeoutRunnable);
        stopRingtone();
        super.onDestroy();
    }
}
