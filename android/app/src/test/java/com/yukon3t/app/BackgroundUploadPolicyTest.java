package com.yukon3t.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The classification rules mirror src/lib/posting-outcome.ts, write-once-upload.ts and post-outbox.ts (see the policy). */
public class BackgroundUploadPolicyTest {

    private static BackgroundUploadPolicy.Classified create(int status, boolean json, boolean hasError, String error, long retryAfter) {
        return BackgroundUploadPolicy.classifyPosting(status, json, hasError, error, retryAfter);
    }

    @Test
    public void createdAnswerIsOk() {
        assertEquals(BackgroundUploadPolicy.Verdict.OK, create(200, true, true, null, -1).verdict);
    }

    @Test
    public void serverVerdictIsFinalExceptServerError() {
        BackgroundUploadPolicy.Classified moderation = create(200, true, true, "moderation", -1);
        assertEquals(BackgroundUploadPolicy.Verdict.STOP, moderation.verdict);
        assertEquals("moderation", moderation.code);
        assertEquals(BackgroundUploadPolicy.Verdict.RETRY, create(200, true, true, "server_error", -1).verdict);
        assertEquals("device_check", create(200, true, true, "device_verification_required", -1).code);
        assertEquals("frameFailed", create(200, true, true, "frame_required", -1).code);
    }

    @Test
    public void limiterWaitsAreClamped() {
        BackgroundUploadPolicy.Classified body = create(200, true, true, "rate_limited", 500);
        assertEquals(BackgroundUploadPolicy.Verdict.WAIT, body.verdict);
        assertEquals(BackgroundUploadPolicy.MIN_RATE_WAIT_MS, body.waitMs);
        assertEquals(BackgroundUploadPolicy.DEFAULT_RATE_WAIT_MS, create(429, true, true, "rate_limited", -1).waitMs);
        assertEquals(BackgroundUploadPolicy.MAX_RATE_WAIT_MS, create(429, true, true, "rate_limited", 999_000).waitMs);
    }

    @Test
    public void statusesWithoutAVerdictBody() {
        assertEquals("stale_deployment", create(404, false, false, null, -1).code);
        assertEquals("unauthorized", create(401, true, true, "unauthorized", -1).code);
        assertEquals("forbidden", create(403, true, true, "forbidden", -1).code);
        assertEquals("too_large", create(413, false, false, null, -1).code);
        assertEquals(BackgroundUploadPolicy.Verdict.RETRY, create(502, false, false, null, -1).verdict);
        assertEquals(BackgroundUploadPolicy.Verdict.RETRY, create(200, false, false, null, -1).verdict);
        assertEquals("invalid", create(400, true, true, "invalid", -1).code);
    }

    @Test
    public void putOutcomes() {
        assertEquals(BackgroundUploadPolicy.PutOutcome.OK, BackgroundUploadPolicy.putOutcome(200, 1));
        assertEquals(BackgroundUploadPolicy.PutOutcome.FAILED, BackgroundUploadPolicy.putOutcome(412, 1));
        assertEquals(BackgroundUploadPolicy.PutOutcome.OK, BackgroundUploadPolicy.putOutcome(412, 2));
        assertEquals(BackgroundUploadPolicy.PutOutcome.RETRY, BackgroundUploadPolicy.putOutcome(503, 1));
        assertEquals(BackgroundUploadPolicy.PutOutcome.RETRY, BackgroundUploadPolicy.putOutcome(429, 1));
        assertEquals(BackgroundUploadPolicy.PutOutcome.FAILED, BackgroundUploadPolicy.putOutcome(403, 1));
    }

    @Test
    public void uploadFailureCodes() {
        assertEquals("upload_timeout", BackgroundUploadPolicy.uploadFailureCode(-1, true));
        assertEquals("network", BackgroundUploadPolicy.uploadFailureCode(-1, false));
        assertEquals("storage_unavailable", BackgroundUploadPolicy.uploadFailureCode(503, false));
        assertEquals("storage_rejected", BackgroundUploadPolicy.uploadFailureCode(403, false));
    }

    @Test
    public void retryableAndReturnedCodes() {
        for (String code : new String[] {"network", "timeout", "server_error", "rate_limited", "offline", "upload_timeout", "storage_unavailable", "presign_failed", "stale_deployment", "aborted"}) {
            assertTrue(code, BackgroundUploadPolicy.isRetryableCode(code));
        }
        assertFalse(BackgroundUploadPolicy.isRetryableCode("moderation"));
        assertFalse(BackgroundUploadPolicy.isRetryableCode(null));
        assertTrue(BackgroundUploadPolicy.returnsToWeb("unauthorized"));
        assertTrue(BackgroundUploadPolicy.returnsToWeb("token_expired"));
        assertFalse(BackgroundUploadPolicy.returnsToWeb("moderation"));
        // stale_deployment is retryable in the web, but a background run cannot fix a build behind: the web takes it back.
        assertFalse(BackgroundUploadPolicy.shouldRetryRun("stale_deployment"));
        assertTrue(BackgroundUploadPolicy.shouldRetryRun("network"));
        assertFalse(BackgroundUploadPolicy.shouldRetryRun("storage_rejected"));
    }

    @Test
    public void timeoutsBackoffAndAge() {
        assertEquals(BackgroundUploadPolicy.MIN_ATTEMPT_TIMEOUT_MS, BackgroundUploadPolicy.attemptTimeoutMs(1000));
        assertEquals(100_000L, BackgroundUploadPolicy.attemptTimeoutMs(30_000_000L));
        assertEquals(800L, BackgroundUploadPolicy.backoffMs(1));
        assertEquals(10_000L, BackgroundUploadPolicy.backoffMs(9));
        assertTrue(BackgroundUploadPolicy.tokenExpired(1000, 1000));
        assertFalse(BackgroundUploadPolicy.tokenExpired(0, 1000));
        assertFalse(BackgroundUploadPolicy.tooOld(0, Long.MAX_VALUE));
        assertTrue(BackgroundUploadPolicy.tooOld(1, BackgroundUploadPolicy.MAX_AGE_MS + 1));
        assertNull(null);
    }

    @Test
    public void onlyTheAppsOwnHttpsHostsAreAllowedAsOrigin() {
        assertTrue(BackgroundUploadPolicy.originAllowed("https://yukon3t.com"));
        assertFalse(BackgroundUploadPolicy.originAllowed("http://yukon3t.com"));
        assertFalse(BackgroundUploadPolicy.originAllowed("https://evil.example"));
        assertFalse(BackgroundUploadPolicy.originAllowed("https://yukon3t.com.evil.example"));
        assertFalse(BackgroundUploadPolicy.originAllowed(null));
    }

    @Test
    public void onlyPlainCodesReachTheLog() {
        assertEquals("presign_failed", BackgroundUploadPolicy.logSafeCode("presign_failed"));
        assertEquals("frameFailed", BackgroundUploadPolicy.logSafeCode("frameFailed"));
        assertEquals("none", BackgroundUploadPolicy.logSafeCode(null));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode(""));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode("https://yukon3t.com/api/posts"));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode("ykbg_eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0.x.y"));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode("/data/user/0/com.yukon3t.app/files/x.mp4"));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode("Something went wrong"));
        assertEquals("other", BackgroundUploadPolicy.logSafeCode("a234567890123456789012345678901234567890x"));
    }
}
