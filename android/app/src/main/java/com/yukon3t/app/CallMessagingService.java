package com.yukon3t.app;

import android.util.Log;

import androidx.annotation.NonNull;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import io.capawesome.capacitorjs.plugins.firebase.messaging.FirebaseMessagingPlugin;

import java.util.Map;

/**
 * The app's ONLY FirebaseMessagingService — see AndroidManifest.xml's own
 * comment on why @capacitor-firebase/messaging's own MessagingService is
 * explicitly removed from the manifest rather than declared alongside this
 * one: Android/Firebase does not reliably deliver to two services sharing
 * the same MESSAGING_EVENT intent-filter, confirmed live as the actual
 * cause of incoming calls silently never ringing at all. Every
 * onMessageReceived/onNewToken here also forwards to
 * FirebaseMessagingPlugin's own static handlers — the exact calls that
 * removed service's own onMessageReceived/onNewToken made — so token
 * issuance and the plugin's own JS listeners (capacitor-bridge.tsx) are
 * unaffected; this class ADDS call-specific handling on top, it doesn't
 * replace the plugin's behavior.
 *
 * Handles the data-only FCM messages sendFcmCallToUser/sendFcmCallCancelToUser
 * (src/lib/fcm.ts) send for incoming/cancelled calls, so a ring still
 * surfaces while the app is backgrounded or the device is asleep/in Doze —
 * the whole reason those messages are sent with android priority "high"
 * instead of relying on the WebView's JS polling (incoming-call-listener.tsx),
 * which is throttled/frozen in that state. Actually building/showing the
 * ring notification is CallForegroundService's job (it needs to be the one
 * holding the foreground-service-backed notification anyway), and whether it
 * is shown right now is IncomingRing's (one ring UI at a time: not while the
 * app is in the foreground showing its own ring card), so this class only
 * reports what arrived.
 *
 * Every other message (a new message, like, comment, Story repost...) is an
 * FCM *notification* message (sendFcmActivityToUser and friends in fcm.ts).
 * Firebase draws those itself only while the app is in the background; with
 * the app open they arrive here, and AlertNotifications posts the same
 * heads-up notification (yk_alerts channel, sound, same tag, same tap) so
 * they show while the app is open too. Call pushes are data-only (no
 * notification block), so they never take that path.
 */
public class CallMessagingService extends FirebaseMessagingService {

    // Only used for the Log.e call below (an unexpected failure) — see
    // CallForegroundService's own TAG field for why this stays sparse.
    private static final String TAG = "YuKon3tCall";

    @Override
    public void onCreate() {
        super.onCreate();
        // The channels ordinary notifications are posted to, created natively
        // as well as from JS (capacitor-bridge.tsx): a push that arrives before
        // the WebView ever created yk_alerts still gets a heads-up banner.
        AlertNotifications.ensureChannels(this);
    }

    @Override
    public void onNewToken(@NonNull String token) {
        super.onNewToken(token);
        FirebaseMessagingPlugin.onNewToken(token);
    }

    @Override
    public void onMessageReceived(@NonNull RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        // Preserves the plugin's own behavior (JS notificationReceived
        // listeners, lastRemoteMessage) for every message, call-related or
        // not — this class ADDS the call handling below, it doesn't
        // replace what the removed service used to do.
        FirebaseMessagingPlugin.onMessageReceived(remoteMessage);

        // An uncaught exception here crashes the whole app process, not just
        // this push handler — same reasoning as CallForegroundService's own
        // top-level try/catch. A missed ring is recoverable (the caller's
        // side still times out normally); a crashed app is not.
        try {
            handleMessageReceived(remoteMessage);
        } catch (Throwable t) {
            Log.e(TAG, "onMessageReceived threw", t);
        }
    }

    private void handleMessageReceived(@NonNull RemoteMessage remoteMessage) {
        Map<String, String> data = remoteMessage.getData();
        String type = data.get("type");

        if (remoteMessage.getNotification() != null && !isCallType(type)) {
            // Only reaches this service while the app is in the foreground
            // (in the background Firebase draws it itself and this isn't called).
            AlertNotifications.showWhileOpen(this, remoteMessage);
            return;
        }

        if (type == null) return;

        String callId = data.get("callId");
        if (callId == null) return;

        if ("incoming_call".equals(type)) {
            String callerName = data.get("callerName");
            String callType = data.get("callType");
            IncomingRing.arrived(
                this,
                callId,
                callerName != null ? callerName : "Someone",
                "VIDEO".equals(callType),
                // The ring offers Message (src/lib/call-push-data.ts incomingCallData).
                "1".equals(data.get("canReply"))
            );
            // The caller's picture, if the server sent one (never for a
            // "Private call"): fetched in the background AFTER the ring has
            // started, and added to the notification only if it arrives
            // while this call is still ringing — see CallAvatarLoader.
            CallAvatarLoader.load(this, callId, data.get("callerAvatarUrl"));
        } else if ("call_cancelled".equals(type)) {
            // Defensive: stopping the service already removes its
            // notification, but cancel directly too in case the service
            // somehow isn't running for this call (e.g. process was killed
            // and restarted between the two pushes). Goes through the
            // service's lock so a picture still downloading can't re-post it.
            IncomingRing.resolved(callId);
            CallForegroundService.cancelRingingNotification(this, callId);
            CallForegroundService.stopRinging(this, callId);
        } else if ("missed_call".equals(type)) {
            // Distinct from call_cancelled: that one only clears the ringing
            // notification, this one leaves a normal (non-ongoing,
            // tap-to-dismiss) "Missed call" notification behind, same as a
            // real phone app — see CallForegroundService.showMissedCallNotification.
            String callerName = data.get("callerName");
            IncomingRing.resolved(callId);
            CallForegroundService.showMissedCallNotification(
                this,
                callId,
                callerName != null ? callerName : "Someone",
                // Where a tap leads: the bell row's page (the caller's
                // profile), see src/lib/missed-call.ts.
                data.get("url")
            );
            // The server sends call_cancelled before missed_call, but FCM does not promise the order: the ring
            // (ringtone + the foreground copy of the notification) stops here too rather than waiting for it.
            CallForegroundService.stopRinging(this, callId);
        }
    }

    private static boolean isCallType(String type) {
        return "incoming_call".equals(type) || "call_cancelled".equals(type) || "missed_call".equals(type);
    }
}
