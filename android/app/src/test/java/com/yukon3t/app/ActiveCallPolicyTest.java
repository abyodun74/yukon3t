package com.yukon3t.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.pm.ServiceInfo;

import org.junit.Test;

public class ActiveCallPolicyTest {

    private static final int PHONE = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
    private static final int MIC = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
    private static final int PLAIN = ActiveCallPolicy.PLAIN;

    @Test
    public void beforeApi29OnlyAPlainForegroundServiceExists() {
        assertArrayEquals(new int[] {PLAIN}, ActiveCallPolicy.typeAttempts(28, true, true));
        assertArrayEquals(new int[] {PLAIN}, ActiveCallPolicy.typeAttempts(24, false, true));
    }

    @Test
    public void api29HasPhoneCallButNoMicrophoneType() {
        assertArrayEquals(new int[] {PHONE, PLAIN}, ActiveCallPolicy.typeAttempts(29, true, true));
    }

    @Test
    public void microphoneTypeNeedsApi30AndTheGrantedPermission() {
        assertArrayEquals(new int[] {PHONE | MIC, PHONE, PLAIN}, ActiveCallPolicy.typeAttempts(30, true, true));
        assertArrayEquals(new int[] {PHONE | MIC, PHONE, PLAIN}, ActiveCallPolicy.typeAttempts(36, true, true));
        assertArrayEquals(new int[] {PHONE, PLAIN}, ActiveCallPolicy.typeAttempts(34, false, true));
    }

    @Test
    public void aSessionWithoutAMicrophoneNeverAsksForTheMicrophoneType() {
        for (int sdk = 29; sdk <= 36; sdk++) {
            assertArrayEquals(new int[] {PHONE, PLAIN}, ActiveCallPolicy.typeAttempts(sdk, true, false));
        }
    }

    @Test
    public void everyLadderEndsInAPlainNotification() {
        for (int sdk = 24; sdk <= 36; sdk++) {
            for (boolean mic : new boolean[] {true, false}) {
                int[] attempts = ActiveCallPolicy.typeAttempts(sdk, mic, mic);
                assertEquals(PLAIN, attempts[attempts.length - 1]);
            }
        }
    }

    @Test
    public void hangUpOnlyEndsTheCallTheNotificationBelongsTo() {
        assertTrue(ActiveCallPolicy.hangUpMatches("call:abc", "call:abc"));
        assertFalse(ActiveCallPolicy.hangUpMatches("call:abc", "call:other"));
        assertFalse(ActiveCallPolicy.hangUpMatches(null, "call:abc"));
        assertFalse(ActiveCallPolicy.hangUpMatches("call:abc", null));
    }
}
