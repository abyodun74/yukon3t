package com.yukon3t.app;

/**
 * Pure state machine (plain JVM tests: ActiveCallLifecycleTest) for what CallForegroundService is doing and which call
 * resources (audio mode and focus, wake lock) it holds because of it.
 *
 * The rules it exists to keep:
 *  - the resources belong to the ACTIVE call only: a ring (which can arrive during a call) never takes the service over
 *    from it, and a ring's end never releases them;
 *  - every way the active call ends (the page's stop, Hang up, the task removed, the service destroyed, a foreground
 *    start that failed) releases them exactly once, and nothing else does;
 *  - a session that has no microphone (a live viewer) holds no audio mode, focus or wake lock at all.
 */
final class ActiveCallLifecycle {

    enum Mode {
        NONE,
        RINGING,
        ACTIVE_CALL,
    }

    /** What an active call holds on the device. */
    interface CallResources {
        /** Voice-call audio mode, audio focus and wake lock: only called for a session that uses the microphone. */
        void acquire();

        void release();
    }

    private final CallResources resources;
    private Mode mode = Mode.NONE;
    private volatile boolean up;
    private boolean holding;

    ActiveCallLifecycle(CallResources resources) {
        this.resources = resources;
    }

    Mode mode() {
        return mode;
    }

    /** Whether an active call is up (any thread). */
    boolean isUp() {
        return up;
    }

    /** Whether the call resources are held right now. */
    boolean isHolding() {
        return holding;
    }

    /**
     * A ring wants the service. False while a call is active: the call keeps the service, and the ring is shown as a
     * plain notification instead (the in-app "end current session and answer?" flow handles the answer).
     */
    boolean beginRinging() {
        if (mode == Mode.ACTIVE_CALL) return false;
        mode = Mode.RINGING;
        return true;
    }

    /** The ring is over (answered, declined, cancelled, out of time). Never touches an active call. */
    void endRinging() {
        if (mode == Mode.RINGING) mode = Mode.NONE;
    }

    /** A call is joined (or its need for the microphone changed). */
    void beginActive(boolean usesMic) {
        releaseResources();
        mode = Mode.ACTIVE_CALL;
        up = true;
        if (usesMic) {
            resources.acquire();
            holding = true;
        }
    }

    /**
     * Whatever ends the service's current job: the active call's resources are released if (and only if) it was the
     * active call. Safe to call any number of times.
     */
    void end() {
        if (mode == Mode.ACTIVE_CALL) releaseResources();
        up = false;
        mode = Mode.NONE;
    }

    /** Whether `end()` right now would end an active call (the caller then also owns its notifications). */
    boolean isActive() {
        return mode == Mode.ACTIVE_CALL;
    }

    private void releaseResources() {
        if (holding) {
            holding = false;
            resources.release();
        }
    }
}
