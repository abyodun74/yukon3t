package com.yukon3t.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

public class ActiveCallLifecycleTest {

    private int acquired;
    private int released;
    private ActiveCallLifecycle lifecycle;

    @Before
    public void setUp() {
        acquired = 0;
        released = 0;
        lifecycle = new ActiveCallLifecycle(new ActiveCallLifecycle.CallResources() {
            @Override
            public void acquire() {
                acquired++;
            }

            @Override
            public void release() {
                released++;
            }
        });
    }

    @Test
    public void aCallWithAMicrophoneHoldsTheResourcesUntilItEnds() {
        lifecycle.beginActive(true);
        assertTrue(lifecycle.isUp());
        assertTrue(lifecycle.isHolding());
        assertEquals(1, acquired);
        lifecycle.end();
        assertFalse(lifecycle.isUp());
        assertFalse(lifecycle.isHolding());
        assertEquals(1, released);
        assertEquals(ActiveCallLifecycle.Mode.NONE, lifecycle.mode());
    }

    @Test
    public void aSessionWithoutAMicrophoneNeverHoldsAudioOrWakeLock() {
        lifecycle.beginActive(false);
        assertTrue(lifecycle.isUp());
        assertFalse(lifecycle.isHolding());
        lifecycle.end();
        assertEquals(0, acquired);
        assertEquals(0, released);
    }

    @Test
    public void aRingDuringACallDoesNotTakeTheServiceOrReleaseAnything() {
        lifecycle.beginActive(true);
        assertFalse(lifecycle.beginRinging());
        assertEquals(ActiveCallLifecycle.Mode.ACTIVE_CALL, lifecycle.mode());
        // Its end (stop, timeout, cancel) does not touch the call.
        lifecycle.endRinging();
        assertTrue(lifecycle.isUp());
        assertTrue(lifecycle.isHolding());
        assertEquals(0, released);
        lifecycle.end();
        assertEquals(1, released);
    }

    @Test
    public void aRingOnItsOwnNeverHoldsOrReleasesCallResources() {
        assertTrue(lifecycle.beginRinging());
        assertEquals(ActiveCallLifecycle.Mode.RINGING, lifecycle.mode());
        lifecycle.end();
        assertEquals(0, acquired);
        assertEquals(0, released);
        assertEquals(ActiveCallLifecycle.Mode.NONE, lifecycle.mode());
    }

    @Test
    public void answeringARingHandsItsServiceToTheCall() {
        lifecycle.beginRinging();
        lifecycle.beginActive(true);
        assertEquals(ActiveCallLifecycle.Mode.ACTIVE_CALL, lifecycle.mode());
        assertTrue(lifecycle.isHolding());
    }

    @Test
    public void everyExitPathReleasesExactlyOnce() {
        // The page's stop, Hang up, the task removed, onDestroy and a failed foreground start all come through end().
        for (int path = 0; path < 5; path++) {
            acquired = 0;
            released = 0;
            lifecycle.beginActive(true);
            lifecycle.end();
            lifecycle.end(); // a second exit path arriving after the first
            assertEquals("path " + path, 1, acquired);
            assertEquals("path " + path, 1, released);
            assertFalse(lifecycle.isUp());
        }
    }

    @Test
    public void aSecondStartWithAChangedMicNeedReleasesBeforeItAcquires() {
        lifecycle.beginActive(false);
        lifecycle.beginActive(true); // a viewer promoted onto the stage
        assertTrue(lifecycle.isHolding());
        assertEquals(1, acquired);
        lifecycle.beginActive(false); // and back
        assertFalse(lifecycle.isHolding());
        assertEquals(1, released);
        lifecycle.end();
        assertEquals(1, released);
    }

    @Test
    public void endRingingNeverEndsAnActiveCall() {
        lifecycle.beginActive(true);
        lifecycle.endRinging();
        assertEquals(ActiveCallLifecycle.Mode.ACTIVE_CALL, lifecycle.mode());
    }
}
