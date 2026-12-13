package com.yukon3t.app;

import android.content.pm.ServiceInfo;

/**
 * Pure rules (plain JVM unit tests: ActiveCallPolicyTest) for CallForegroundService's active-call mode.
 *
 * Foreground service types are enforced differently release over release, so the active call asks for the richest
 * type it may hold and steps down through the ladder when Android refuses (SecurityException, or
 * ForegroundServiceStartNotAllowedException on API 31+): phoneCall | microphone, then phoneCall alone, then a plain
 * notification. The microphone type exists from API 30, needs RECORD_AUDIO already granted, and on API 34+ also
 * needs the app to be in a state that may start a microphone service (the call is started from the person's own
 * accept / start while the app is visible), which is why the step down matters.
 */
final class ActiveCallPolicy {

    private ActiveCallPolicy() {}

    /** The "no type" step: a notification only, the service is not in the foreground. */
    static final int PLAIN = -1;

    /** How long the call keeps the CPU awake at most (released earlier when the call ends). */
    static final long WAKE_LOCK_MAX_MS = 4L * 60L * 60L * 1000L;

    /** How long after a Hang up tap the notification waits for the page to end the call before it says so. */
    static final long HANG_UP_ACK_MS = 6_000L;

    /**
     * Types to try, in order, for startForeground(): each is a ServiceInfo type mask, or PLAIN (a real startForeground
     * with no type). A session that does not use the microphone (a live viewer) never asks for the microphone type.
     */
    static int[] typeAttempts(int sdkInt, boolean microphoneGranted, boolean usesMic) {
        if (sdkInt < 29) return new int[] {PLAIN};
        if (usesMic && sdkInt >= 30 && microphoneGranted) {
            return new int[] {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL,
                PLAIN,
            };
        }
        return new int[] {ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL, PLAIN};
    }

    /**
     * Whether a Hang up from the notification may be applied to the call the service is showing: the page sends the
     * key of the session it is in, so a tap on a stale notification can never end a different, newer call.
     */
    static boolean hangUpMatches(String notificationKey, String pageKey) {
        if (notificationKey == null || pageKey == null) return false;
        return notificationKey.equals(pageKey);
    }
}
