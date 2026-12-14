package com.yukon3t.app;

/**
 * The small, pure rules of the native background uploader (no Android, no JSON, no I/O), so they can be read and
 * unit-tested on the JVM. Each one mirrors a web rule and names it, so a change there is changed here too:
 *   classifyPosting      src/lib/posting-outcome.ts classifyPostingTransport (a create route's answer)
 *   putOutcome           src/lib/write-once-upload.ts putAttemptOutcome (a PUT to a presigned URL)
 *   uploadFailureCode    src/lib/upload-errors.ts uploadFailureCode
 *   isRetryableCode      src/lib/post-outbox.ts RETRY_CODES
 *   backoffMs            src/lib/fetch-retry.ts backoffDelayMs shape (exponential, capped)
 *   MULTIPART_*          src/lib/upload-client.ts (32 MB threshold, 16 MB parts as the server answers, 6 tries a part)
 */
final class BackgroundUploadPolicy {
    private BackgroundUploadPolicy() {}

    static final long MULTIPART_MIN_BYTES = 32L * 1024L * 1024L;
    static final int PART_ATTEMPTS = 6;
    static final int PUT_ATTEMPTS_DEFAULT = 3;
    static final int PUT_ATTEMPTS_VIDEO = 6;
    static final long MIN_ATTEMPT_TIMEOUT_MS = 15_000L;
    /** A conservative mobile-data floor (about 2.4 Mbps), the same figure as the web client's. */
    static final long WORST_CASE_BYTES_PER_SECOND = 300_000L;
    static final long DEFAULT_RATE_WAIT_MS = 15_000L;
    static final long MIN_RATE_WAIT_MS = 2_000L;
    static final long MAX_RATE_WAIT_MS = 60_000L;
    /** Within one run, tries of one request before the whole run is handed back to WorkManager's backoff. */
    static final int REQUEST_ATTEMPTS = 3;

    enum Verdict { OK, RETRY, WAIT, STOP }

    /** What one answer of a create route means. */
    static final class Classified {
        final Verdict verdict;
        /** A failure code (STOP: the server's code or stale_deployment / unauthorized / forbidden; RETRY: network, timeout, server_error). */
        final String code;
        final long waitMs;

        Classified(Verdict verdict, String code, long waitMs) {
            this.verdict = verdict;
            this.code = code;
            this.waitMs = waitMs;
        }
    }

    static boolean isRetryableStatus(int status) {
        return status == 408 || status == 425 || status == 429 || (status >= 500 && status <= 599);
    }

    static long clampRateWaitMs(long ms) {
        if (ms <= 0) return DEFAULT_RATE_WAIT_MS;
        return Math.min(MAX_RATE_WAIT_MS, Math.max(MIN_RATE_WAIT_MS, ms));
    }

    /**
     * @param status      the HTTP status
     * @param jsonObject  the body parsed as a JSON object (false for anything else: a captive portal, a proxy page)
     * @param hasErrorKey the object has an "error" key (null counts as present)
     * @param errorCode   its "error" string, or null when it is null / not a string
     * @param retryAfterMs the answer's retryAfterMs (body) or Retry-After (header), or -1
     */
    static Classified classifyPosting(int status, boolean jsonObject, boolean hasErrorKey, String errorCode, long retryAfterMs) {
        if (status >= 200 && status <= 299 && jsonObject && hasErrorKey) {
            if (errorCode == null) return new Classified(Verdict.OK, null, 0);
            if ("rate_limited".equals(errorCode)) return new Classified(Verdict.WAIT, errorCode, clampRateWaitMs(retryAfterMs));
            // The write failed after the checks passed and nothing is stored: the same key is safe again.
            if ("server_error".equals(errorCode)) return new Classified(Verdict.RETRY, "server_error", 0);
            // The web outbox words createPost's "device_verification_required" as device_check.
            if ("device_verification_required".equals(errorCode)) return new Classified(Verdict.STOP, "device_check", 0);
            if ("frame_required".equals(errorCode)) return new Classified(Verdict.STOP, "frameFailed", 0);
            return new Classified(Verdict.STOP, errorCode, 0);
        }
        if (status == 404) return new Classified(Verdict.STOP, "stale_deployment", 0);
        if (status == 401) return new Classified(Verdict.STOP, "unauthorized", 0);
        if (status == 403) return new Classified(Verdict.STOP, "forbidden", 0);
        if (status == 429) return new Classified(Verdict.WAIT, "rate_limited", clampRateWaitMs(retryAfterMs));
        if (status == 400 && errorCode != null) return new Classified(Verdict.STOP, errorCode, 0);
        if (status == 413) return new Classified(Verdict.STOP, "too_large", 0);
        // 408, 5xx, or a 2xx that was not our JSON.
        return new Classified(Verdict.RETRY, "server_error", 0);
    }

    enum PutOutcome { OK, RETRY, FAILED }

    /** A PUT to a write-once presigned URL: a 412 counts as stored only on a retry (the first try may have reached storage). */
    static PutOutcome putOutcome(int status, int attempt) {
        if (status >= 200 && status <= 299) return PutOutcome.OK;
        if (status == 412) return attempt >= 2 ? PutOutcome.OK : PutOutcome.FAILED;
        if (isRetryableStatus(status)) return PutOutcome.RETRY;
        return PutOutcome.FAILED;
    }

    /** The code for the LAST failed try of a PUT or a part. status < 0 = no answer (timeout when timedOut, else a rejected connection). */
    static String uploadFailureCode(int status, boolean timedOut) {
        if (status < 0) return timedOut ? "upload_timeout" : "network";
        if (isRetryableStatus(status)) return "storage_unavailable";
        return "storage_rejected";
    }

    /** The code for a presign / multipart route that answered with this status (null = it answered fine). */
    static String presignFailureCode(int status) {
        if (status == 404) return "stale_deployment";
        if (status == 401) return "unauthorized";
        if (status == 403) return "forbidden";
        if (status == 429) return "rate_limited";
        return "presign_failed";
    }

    /** Failures another try later may fix as they are (post-outbox.ts RETRY_CODES). */
    static boolean isRetryableCode(String code) {
        if (code == null) return false;
        switch (code) {
            case "network":
            case "timeout":
            case "server_error":
            case "rate_limited":
            case "offline":
            case "upload_timeout":
            case "storage_unavailable":
            case "presign_failed":
            case "stale_deployment":
            case "aborted":
                return true;
            default:
                return false;
        }
    }

    /**
     * Failures the native side cannot or should not settle: the web layer takes the item back into its own queue (its
     * cookie session may still be good, and it knows how to word and handle each). Everything else not retryable is
     * a verdict the person must see (moderation, too_large, invalid, device_check ...): it is parked as failed.
     */
    static boolean returnsToWeb(String code) {
        return "unauthorized".equals(code) || "forbidden".equals(code) || "stale_deployment".equals(code)
            || "token_expired".equals(code) || "cancelled".equals(code);
    }

    /** Whether WorkManager should run the job again for this failure code (retryable, and not a code the web takes over). */
    static boolean shouldRetryRun(String code) {
        return isRetryableCode(code) && !"stale_deployment".equals(code);
    }

    static long attemptTimeoutMs(long bytes) {
        return Math.max(MIN_ATTEMPT_TIMEOUT_MS, (bytes * 1000L) / WORST_CASE_BYTES_PER_SECOND);
    }

    /** A part's PUT may use only its share of the uplink: up to 4 parts are in flight in the web client; this uploader sends them one at a time. */
    static long partTimeoutMs(long partBytes) {
        return attemptTimeoutMs(partBytes);
    }

    /** In-run backoff between tries of one request: 0.8s, 1.6s, 3.2s ... capped at 10s (the web's withRetry base is 800 ms). */
    static long backoffMs(int attempt) {
        long ms = 800L << Math.min(Math.max(attempt - 1, 0), 4);
        return Math.min(ms, 10_000L);
    }

    /** The token carries its own expiry: a run that starts after it can only hand the item back to the web. */
    static boolean tokenExpired(long expiresAtMs, long nowMs) {
        return expiresAtMs > 0 && nowMs >= expiresAtMs;
    }

    /** The item is dropped after the same 7 days as the web outbox's. */
    static final long MAX_AGE_MS = 7L * 24L * 60L * 60L * 1000L;

    /** The app's own hosts: the only origins a job may talk to (the token must never go to anything else). */
    static final String[] ALLOWED_ORIGINS = {"https://yukon3t.com", "https://www.yukon3t.com"};

    static boolean originAllowed(String origin) {
        if (origin == null) return false;
        for (String allowed : ALLOWED_ORIGINS) {
            if (allowed.equals(origin)) return true;
        }
        return false;
    }

    static boolean tooOld(long createdAtMs, long nowMs) {
        return createdAtMs > 0 && nowMs - createdAtMs >= MAX_AGE_MS;
    }

    /**
     * A result code as it may appear in logcat: only a short identifier (letters, digits, underscore, at most 40), else
     * "other", so a server answer that is not a plain code (a message, a URL, a token) never reaches the log.
     */
    static String logSafeCode(String code) {
        if (code == null) return "none";
        if (code.isEmpty() || code.length() > 40) return "other";
        for (int i = 0; i < code.length(); i++) {
            char c = code.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_';
            if (!ok) return "other";
        }
        return code;
    }
}
