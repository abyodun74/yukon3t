package com.yukon3t.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.yukon3t.app.IncomingRingState.Step;

import org.junit.Before;
import org.junit.Test;

public class IncomingRingStateTest {

    private static final long T0 = 1_000_000;
    private IncomingRingState state;

    @Before
    public void setUp() {
        state = new IncomingRingState();
    }

    private Step arriveInBackground() {
        return state.onRingArrived("c1", "Ana", true, true, T0, false);
    }

    private Step arriveInForeground() {
        return state.onRingArrived("c1", "Ana", true, true, T0, true);
    }

    @Test
    public void ringsNativelyWhenTheAppIsOutOfSight() {
        assertEquals(Step.RAISE, arriveInBackground());
        assertEquals("c1", state.ringCallId());
        assertEquals("Ana", state.ringCallerName());
        assertTrue(state.ringIsVideo());
        assertTrue(state.ringCanReply());
    }

    @Test
    public void neverRaisesTheNativeRingOverTheAppsOwnCard() {
        assertEquals(Step.WAIT_FOR_APP, arriveInForeground());
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 500, true));
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
        assertEquals(Step.NONE, state.onAppReturned(T0 + 4_000));
    }

    @Test
    public void ringsNativelyAfterAllWhenTheCardNeverComes() {
        assertEquals(Step.WAIT_FOR_APP, arriveInForeground());
        assertEquals(Step.RAISE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
        // A late card then takes over.
        assertEquals(Step.SILENCE, state.onAppClaimed("c1", T0 + 5_000, true));
    }

    @Test
    public void aClaimThatBeatThePushKeepsTheNativeRingDown() {
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 - 300, true));
        assertEquals(Step.NONE, arriveInForeground());
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
    }

    @Test
    public void anEarlyClaimStillRingsNativelyWhenTheAppIsOutOfSight() {
        state.onAppClaimed("c1", T0 - 300, true);
        assertEquals(Step.RAISE, arriveInBackground());
    }

    @Test
    public void theCardSilencesARingThatCameInTheBackground() {
        arriveInBackground();
        assertEquals(Step.SILENCE, state.onAppClaimed("c1", T0 + 2_000, true));
    }

    @Test
    public void aClaimFromAPageRunningInTheBackgroundSilencesNothing() {
        arriveInBackground();
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 1_000, false));
        // ...but the card is back on screen once the app is.
        assertEquals(Step.SILENCE, state.onAppReturned(T0 + 2_000));
    }

    @Test
    public void leavingTheAppWhileItStillRingsRaisesTheNativeRing() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 500, true);
        assertEquals(Step.RAISE, state.onAppLeft(T0 + 10_000, true));
        assertEquals(Step.NONE, state.onAppLeft(T0 + 10_500, true));
        // Back in the app: the card is the ring again.
        assertEquals(Step.SILENCE, state.onAppReturned(T0 + 12_000));
        assertEquals(Step.NONE, state.onAppReturned(T0 + 12_500));
    }

    @Test
    public void theScreenGoingOffIsNotLeavingTheApp() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 500, true);
        assertEquals(Step.NONE, state.onAppLeft(T0 + 10_000, false));
    }

    @Test
    public void anUnclaimedRingIsNotSilencedOnReturn() {
        arriveInBackground();
        assertEquals(Step.NONE, state.onAppReturned(T0 + 1_000));
    }

    @Test
    public void aRingThatIsOverIsNeverRaisedAgain() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 500, true);
        state.onResolved("c1");
        assertNull(state.ringCallId());
        assertEquals(Step.NONE, state.onAppLeft(T0 + 1_000, true));
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
        assertEquals(Step.NONE, state.onAppReturned(T0 + 2_000));
    }

    @Test
    public void aRingOutOfTimeIsNeverRaisedAgain() {
        arriveInForeground();
        assertEquals(Step.NONE, state.onAppLeft(T0 + IncomingRingState.RING_WINDOW_MS, true));
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.RING_WINDOW_MS));
    }

    @Test
    public void resolvingAnotherCallLeavesThisRingAlone() {
        arriveInForeground();
        state.onResolved("c2");
        state.onResolved(null);
        assertEquals("c1", state.ringCallId());
        assertEquals(Step.RAISE, state.onAppLeft(T0 + 1_000, true));
    }

    @Test
    public void theMessageActionStopsTheRingButKeepsTheCallRinging() {
        arriveInBackground();
        state.onReplyOpened("c1", T0 + 2_000);
        assertEquals("c1", state.ringCallId());
        // The reply panel is on screen: nothing to silence on return, and the ring comes back if the app is left.
        assertEquals(Step.NONE, state.onAppReturned(T0 + 2_100));
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 2_200, true));
        assertEquals(Step.RAISE, state.onAppLeft(T0 + 20_000, true));
    }

    @Test
    public void aRepeatedPushForTheSameRingDoesNotRingTwice() {
        arriveInBackground();
        assertEquals(Step.NONE, state.onRingArrived("c1", "Ana", true, true, T0 + 1_000, false));
        assertEquals(Step.NONE, state.onRingArrived("c1", "Ana", true, true, T0 + 1_000, true));
    }

    @Test
    public void aNewCallReplacesTheOldRing() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 500, true);
        assertEquals(Step.RAISE, state.onRingArrived("c2", "Ben", false, false, T0 + 2_000, false));
        assertEquals("c2", state.ringCallId());
        assertFalse(state.ringCanReply());
        // The old call's claim doesn't carry over.
        assertEquals(Step.NONE, state.onAppReturned(T0 + 3_000));
    }

    // ---- What is left of the ring window when the native ring is raised (CallForegroundService's timeout). ----

    @Test
    public void aRingRaisedAtOnceRingsForTheWholeWindow() {
        arriveInBackground();
        assertEquals(IncomingRingState.RING_WINDOW_MS, state.ringRemainingMs(T0));
    }

    @Test
    public void aRingRaisedLateStopsWhenTheCallsWindowDoes() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 500, true);
        assertEquals(Step.RAISE, state.onAppLeft(T0 + 50_000, true));
        assertEquals(IncomingRingState.RING_WINDOW_MS - 50_000, state.ringRemainingMs(T0 + 50_000));
    }

    @Test
    public void nothingIsLeftOnceTheRingIsOverOrOutOfTime() {
        assertEquals(0, state.ringRemainingMs(T0));
        arriveInBackground();
        assertEquals(0, state.ringRemainingMs(T0 + IncomingRingState.RING_WINDOW_MS));
        state.onResolved("c1");
        assertEquals(0, state.ringRemainingMs(T0 + 1_000));
    }

    // ---- Whole scenarios, one ring UI at a time. "native" = CallForegroundService's notification + ringtone. ----

    /** App open: the card is the only ring; Decline / Message / Accept on the card end it. */
    @Test
    public void scenarioAppOpenTheCardIsTheOnlyRing() {
        assertEquals(Step.WAIT_FOR_APP, arriveInForeground());
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 300, true));
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
        // Card's Decline / reply / Accept: the page releases the ring (releaseIncomingRing).
        state.onResolved("c1");
        assertEquals(Step.NONE, state.onAppLeft(T0 + 5_000, true));
        assertEquals(Step.NONE, state.onAppReturned(T0 + 6_000));
    }

    /** App in the background (or killed: a fresh process has fresh state): the native ring is the only ring. */
    @Test
    public void scenarioAppInTheBackgroundRingsNatively() {
        assertEquals(Step.RAISE, arriveInBackground());
        // The page may get the realtime signal in the background and draw its card: no claim while hidden.
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 800, false));
        // Accept / Decline on the notification: MainActivity resolves the ring and stops the service.
        state.onResolved("c1");
        assertEquals(Step.NONE, state.onAppReturned(T0 + 2_000));
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 2_100, true));
        assertEquals(Step.NONE, state.onAppLeft(T0 + 9_000, true));
    }

    /**
     * Locked phone: the native ring's full-screen intent opens the app over the lock screen (notification body, no
     * action). The app comes to the foreground and its card takes over: the native ring stops, the card rings.
     */
    @Test
    public void scenarioLockedPhoneTheFullScreenCardTakesOver() {
        assertEquals(Step.RAISE, arriveInBackground());
        assertEquals(Step.NONE, state.onAppReturned(T0 + 700));
        assertEquals(Step.SILENCE, state.onAppClaimed("c1", T0 + 1_200, true));
        // The power button: the screen goes off, nothing rings again (a phone's ringer is silenced the same way).
        assertEquals(Step.NONE, state.onAppLeft(T0 + 4_000, false));
    }

    /** Message on the notification: ring stops, the call still rings for the caller, the app shows the replies. */
    @Test
    public void scenarioMessageFromTheNotification() {
        assertEquals(Step.RAISE, arriveInBackground());
        state.onReplyOpened("c1", T0 + 3_000);
        assertEquals(Step.NONE, state.onAppReturned(T0 + 3_100));
        assertEquals(Step.NONE, state.onAppClaimed("c1", T0 + 3_400, true));
        // A reply is picked: declined with the reply, the ring is over.
        state.onResolved("c1");
        assertEquals(Step.NONE, state.onAppLeft(T0 + 8_000, true));
    }

    /** Answered or declined on another device, or the caller hung up: call_cancelled resolves it everywhere. */
    @Test
    public void scenarioResolvedElsewhereWhileRingingNatively() {
        arriveInBackground();
        state.onResolved("c1");
        assertNull(state.ringCallId());
        assertEquals(Step.NONE, state.onAppReturned(T0 + 1_000));
        assertEquals(Step.NONE, state.onAppLeft(T0 + 2_000, true));
    }

    /** ...also while the app was still waiting for its card: the grace running out raises nothing. */
    @Test
    public void scenarioResolvedElsewhereDuringTheClaimGrace() {
        assertEquals(Step.WAIT_FOR_APP, arriveInForeground());
        state.onResolved("c1");
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
    }

    /** Nobody answers: past the ring window nothing is raised, whatever the app does. */
    @Test
    public void scenarioTimeout() {
        arriveInForeground();
        state.onAppClaimed("c1", T0 + 300, true);
        long late = T0 + IncomingRingState.RING_WINDOW_MS + 1;
        assertEquals(Step.NONE, state.onAppLeft(late, true));
        assertEquals(Step.NONE, state.onAppReturned(late));
        assertEquals(Step.NONE, state.onAppClaimed("c1", late, true));
    }

    /** The app is left within the claim grace, before its card came: the native ring is raised once, not twice. */
    @Test
    public void scenarioLeftBeforeTheCardCame() {
        assertEquals(Step.WAIT_FOR_APP, arriveInForeground());
        assertEquals(Step.RAISE, state.onAppLeft(T0 + 1_000, true));
        assertEquals(Step.NONE, state.onClaimGraceOver("c1", T0 + IncomingRingState.APP_CLAIM_GRACE_MS));
    }

    @Test
    public void claimsAndPushesWithoutACallIdAreIgnored() {
        assertEquals(Step.NONE, state.onRingArrived(null, "Ana", false, false, T0, false));
        assertEquals(Step.NONE, state.onAppClaimed(null, T0, true));
        assertNull(state.ringCallId());
    }
}
