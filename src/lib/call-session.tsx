"use client";

import { closeAllOverlays, sessionStartClosesOverlays } from "@/lib/overlay-registry";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject,
  type ReactNode,
} from "react";
import type { DailyCall } from "@daily-co/daily-js";
import { noteCallSessionKind } from "@/lib/call-prewarm";
import {
  startActiveCallForeground,
  stopActiveCallForeground,
  onHangUpFromNotification,
} from "@/lib/call-foreground-native";
import { callNotificationText, sessionUsesMic, shouldHangUpFromNotification } from "@/lib/call-background-rules";
import { useCallsText } from "@/components/calls-text";
import { startScreenCaptureWatch, stopScreenCaptureWatch } from "@/lib/screen-capture-guard";
import { beginCallMediaHold, endCallMediaHold } from "@/lib/video-playback-guard";
import { useReloadHold } from "@/lib/stale-build-client";
import { sessionNeedsWakeLock } from "@/lib/call-resilience";
import { leaveCallSession } from "@/lib/call-session-leave";
import { sessionSwitch } from "@/lib/session-switch-instance";
import type { OngoingSessionKind } from "@/lib/session-switch";

type StartSessionInput = {
  /** Dedupe key — e.g. `call:${callId}` or `live:${liveStreamId}`. Starting a
   * session with a key that's already active just re-expands it instead of
   * tearing down and rejoining the Daily room. */
  key: string;
  roomUrl: string;
  token: string;
  type: "AUDIO" | "VIDEO";
  activeSpeakerMode?: boolean;
  /** "custom" renders LiveVideoFrame's own hand-rolled video grid instead
   * of CallFrame's Daily Prebuilt iframe — used by live streams, see
   * live-stream-room.tsx and src/components/live-video-frame.tsx for why.
   * "direct" renders DirectCallFrame — the same hand-rolled approach, but
   * for a regular 1:1 call instead of a broadcaster grid, chosen so its
   * draggable self-view has a real local MediaStreamTrack to attach to
   * (Prebuilt's local track isn't actually playable from the parent page —
   * see call-frame.tsx and direct-call-frame.tsx). Used by call-button.tsx
   * and incoming-call-listener.tsx. Omitted (Prebuilt) for Collab. */
  renderer?: "prebuilt" | "custom" | "direct";
  /** Shown in the minimized widget. */
  label: string;
  /** Whether this side sends its microphone (see sessionUsesMic): a live room sets it when a viewer is put on the stage. */
  usesMic?: boolean;
  /** Caller's own cleanup (endCall()/setState/router.push, etc.) — invoked
   * once when the call actually ends, regardless of whether the component
   * that started it is still mounted. */
  onLeave: () => void;
  /** Set only for a 1:1 call (renderer: "direct") — whether the call row
   * has already ended server-side. DirectCallFrame asks this before
   * retrying a dropped connection and while waiting on a vanished peer, so
   * a call the other side ended is torn down instead of rejoined (see
   * call-resilience.ts). Like onLeave, it has to work with whichever
   * component started the call long since unmounted. */
  isOver?: () => Promise<boolean>;
  /** Set only for a 1:1 call (renderer: "direct") — lets GlobalCallFrame
   * offer "Add person" and follow who is in the call (see useCallRoster),
   * again without relying on whichever component started it. */
  call?: { callId: string; currentUserId: string; role?: "caller" | "callee" };
  /** Set only for a Collab session — lets GlobalCallFrame offer the
   * "Upload material" control and shared-material overlay while fullscreen
   * (see collab-material.ts), which needs to work regardless of whether
   * CollabSessionRoom's own page is even still mounted underneath. */
  collab?: { collabId: string; conversationId: string };
  /** Set only for a live stream (renderer: "custom") — lets LiveVideoFrame
   * show each other broadcaster's own mute/unmute control only to the
   * actual stream host, never to an approved guest/co-host (who also holds
   * an owner-level Daily token — see daily.ts's createMeetingToken comment
   * — but isn't the host this feature is scoped to). */
  isHost?: boolean;
};

type CallSessionContextValue = {
  session: StartSessionInput | null;
  minimized: boolean;
  dailyCall: DailyCall | null;
  setDailyCall: (call: DailyCall | null) => void;
  startSession: (session: StartSessionInput) => void;
  endSession: () => void;
  /**
   * Ends the session with `key` as the user's own leave does: its onLeave, then endSession. Runs onLeave at most once
   * per session and does nothing once that session is no longer the one shown, so a late "left-meeting" from a
   * session already left (or replaced) can never end the next one. GlobalCallFrame's leave handlers come through here.
   */
  finishSession: (key: string) => void;
  /**
   * The user's own hang-up — the in-call Leave/Hang up buttons come
   * through here, and so does iOS's CallKit End on a call answered on that
   * iPhone (incoming-call-listener.tsx's callEnded handler). A 1:1 call (renderer:
   * "direct") is ended directly rather than by calling leave() and waiting
   * for "left-meeting": DirectCallFrame treats every "left-meeting" it sees
   * as an involuntary drop to reconnect from, and leave() doesn't even fire
   * one when the call is already out of the room mid-reconnect (confirmed
   * in daily-js: it resolves immediately from the "left-meeting"/"error"
   * states). Everything else still hangs up via leave(), as before.
   */
  hangUp: () => void;
  minimize: () => void;
  expand: () => void;
  /**
   * Daily's own documented pattern for picking up a new permission/token
   * mid-call is leave() then join() again on the same call instance — not a
   * bare join() while already joined (confirmed unsupported: it silently
   * no-ops rather than reconnecting). But that leave() fires "left-meeting",
   * which GlobalCallFrame's onLeave wires straight to endSession() — meant
   * for a real hangup, not an internal reconnect (see live-stream-room.tsx's
   * canSend-token-refresh flow). Setting this ref true around that
   * leave()+join() pair tells GlobalCallFrame to skip endSession() for that
   * one "left-meeting" event.
   */
  reconnectingRef: MutableRefObject<boolean>;
};

const CallSessionContext = createContext<CallSessionContextValue | null>(null);

// Everything that can change whether this side's camera is on, including a
// rejoin (the local participant is emptied on leaving the room).
const LOCAL_VIDEO_EVENTS = ["participant-updated", "joined-meeting", "left-meeting"] as const;

/** Whether this side's camera is on in `call`, or null when there's no local participant to tell from yet. */
function localVideoOn(call: DailyCall | null): boolean | null {
  const state = call?.participants().local?.tracks.video.state;
  if (state === undefined) return null;
  return state !== "off" && state !== "blocked";
}

/**
 * Root-mounted so a call/live-stream session survives navigating away from
 * whichever page started it (see src/components/global-call-frame.tsx, the
 * one place <CallFrame> actually gets rendered) — CallButton/
 * IncomingCallListener/LiveStreamRoom all register here instead of mounting
 * their own <CallFrame>, keeping their own ringing/duplicate-call/stage UI
 * exactly as before.
 */
export function CallSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StartSessionInput | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [dailyCall, setDailyCall] = useState<DailyCall | null>(null);
  // The Android call notification's wording, in the reader's language (read when a session starts).
  const { t: callsText } = useCallsText();
  const callsTextRef = useRef(callsText);
  useEffect(() => {
    callsTextRef.current = callsText;
  });
  // The microphone state the native call service was last told about for the session on screen.
  const nativeMicRef = useRef<boolean | null>(null);

  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  });
  // Coarse context for Daily setup/prewarm error reports only (call-prewarm.ts dailySlotDiagnostics).
  const sessionRenderer = session ? (session.renderer ?? "prebuilt") : null;
  useEffect(() => {
    noteCallSessionKind(sessionRenderer);
  }, [sessionRenderer]);
  const dailyCallRef = useRef(dailyCall);
  useEffect(() => {
    dailyCallRef.current = dailyCall;
  });
  const reconnectingRef = useRef(false);
  // Whether this provider holds the page's media for a call (beginCallMediaHold): taken once per session, released
  // once, however many times a start (a new call replacing one) or an end (several leave paths) runs.
  const callMediaHeldRef = useRef(false);
  // A stale-build reload would hang up the call or drop the live stream.
  useReloadHold("call", session !== null);

  const startSession = useCallback((next: StartSessionInput) => {
    // A new call closes every picker, sheet and list dialog that is open (the Connections list's "Calling…" sheet, a
    // share sheet, the create picker...), so nothing can stay on top of or behind it; the call UI itself is on the call
    // layer above everything else (src/lib/overlay-layers.ts). Checked before the same-key early return, which it
    // also covers: a second start of the same call closes nothing twice.
    if (sessionStartClosesOverlays(sessionRef.current?.key, next)) closeAllOverlays();
    if (sessionRef.current?.key === next.key) {
      setMinimized(false);
      // A live viewer put on the stage now sends a microphone: tell the native service (a no-op for everyone else).
      const mic = sessionUsesMic(next);
      if (nativeMicRef.current !== null && nativeMicRef.current !== mic) {
        nativeMicRef.current = mic;
        startActiveCallForeground(next.key, next.label, next.type === "VIDEO", mic, callNotificationText(next, callsTextRef.current));
      }
      return;
    }
    setSession(next);
    setMinimized(false);
    const usesMic = sessionUsesMic(next);
    nativeMicRef.current = usesMic;
    startActiveCallForeground(next.key, next.label, next.type === "VIDEO", usesMic, callNotificationText(next, callsTextRef.current));
    startScreenCaptureWatch();
    // Fires for both sides of a call — the callee (via
    // IncomingCallListener, which already separately pauses from the
    // moment it starts ringing, before this even runs) and the caller
    // (via CallButton, which has no "ringing" state of its own and only
    // ever reaches this point) — confirmed live that pausing only from
    // the ringing side left a playing video fighting the call's own
    // audio for whoever placed the call. beginCallMediaHold pauses every
    // video and audio in the app and keeps autoplay from starting until
    // endSession (see video-playback-guard.ts).
    if (!callMediaHeldRef.current) {
      callMediaHeldRef.current = true;
      beginCallMediaHold();
    }
  }, []);

  const endSession = useCallback(() => {
    setSession(null);
    setMinimized(false);
    setDailyCall(null);
    stopActiveCallForeground();
    nativeMicRef.current = null;
    stopScreenCaptureWatch();
    if (callMediaHeldRef.current) {
      callMediaHeldRef.current = false;
      endCallMediaHold();
    }
  }, []);

  // Sessions whose onLeave already ran: each runs once, whichever leave path gets there first.
  const finishedRef = useRef(new WeakSet<StartSessionInput>());
  const finishSession = useCallback(
    (key: string) => {
      const current = sessionRef.current;
      if (!current || current.key !== key || finishedRef.current.has(current)) return;
      finishedRef.current.add(current);
      // Cleared now, not on the next render: the switch (session-switch.ts) polls whether this session is gone.
      sessionRef.current = null;
      current.onLeave();
      endSession();
    },
    [endSession],
  );

  const hangUp = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (current.renderer === "direct") {
      finishSession(current.key);
      return;
    }
    // No Daily call object to leave (it could never be created, e.g. a device that can't run calls, see
    // src/lib/webrtc-support.ts): there is no "left-meeting" to wait for, so the session ends here, or Leave would
    // do nothing at all.
    const call = dailyCallRef.current;
    if (!call) {
      finishSession(current.key);
      return;
    }
    call.leave();
  }, [finishSession]);

  // Hang up in the ongoing-call notification (Android): ends the session through the same hangUp as the in-call button,
  // only when it is the session the notification was posted for.
  useEffect(
    () =>
      onHangUpFromNotification((callKey) => {
        if (shouldHangUpFromNotification(sessionRef.current?.key, callKey)) hangUp();
      }),
    [hangUp],
  );

  // The current session as an ongoing session for arrivals (src/lib/session-switch.ts): an incoming call or a live
  // invite accepted while it is up asks "Do you want to end current session and answer?" first, and "End and
  // answer" leaves it through leaveCallSession (the same path as hangUp, bounded).
  const sessionKey = session?.key ?? null;
  const sessionKind: OngoingSessionKind | null = !session
    ? null
    : session.renderer === "direct"
      ? "call"
      : session.renderer === "custom"
        ? session.isHost
          ? "liveHost"
          : "liveViewer"
        : "collab";
  useEffect(() => {
    if (!sessionKey || !sessionKind) return undefined;
    return sessionSwitch.register({
      key: sessionKey,
      kind: sessionKind,
      leave: () => {
        const current = sessionRef.current;
        if (!current || current.key !== sessionKey) return undefined;
        return leaveCallSession({
          key: sessionKey,
          renderer: current.renderer,
          dailyCall: dailyCallRef.current,
          isCurrent: () => sessionRef.current?.key === sessionKey,
          finish: finishSession,
          wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        });
      },
    });
  }, [sessionKey, sessionKind, finishSession]);

  // Only a 1:1 call needs this (see sessionNeedsWakeLock) — the other
  // renderers hand their call object over too, but it's never read for them.
  const directCall = session?.renderer === "direct" ? dailyCall : null;
  const subscribeLocalVideo = useCallback(
    (onChange: () => void) => {
      if (!directCall) return () => {};
      LOCAL_VIDEO_EVENTS.forEach((event) => directCall.on(event, onChange));
      return () => LOCAL_VIDEO_EVENTS.forEach((event) => directCall.off(event, onChange));
    },
    [directCall],
  );
  const directLocalVideoOn = useSyncExternalStore(
    subscribeLocalVideo,
    () => localVideoOn(directCall),
    () => null,
  );

  // Keeps the screen from dimming and locking by itself while there's
  // something on it to watch — an auto-lock mid-call is what backgrounds the
  // page in the first place. Not for a 1:1 audio call, where a lit screen
  // against the user's ear is the bigger problem (see sessionNeedsWakeLock).
  // The browser drops the lock whenever the page is hidden, so it's
  // re-requested each time the page comes back. Best-effort: not every
  // WebView has the API, and a request can be refused (battery saver, page
  // not visible yet) — neither is worth surfacing.
  const wantsWakeLock =
    session !== null &&
    sessionNeedsWakeLock({ renderer: session.renderer, type: session.type, localVideoOn: directLocalVideoOn });
  useEffect(() => {
    if (!wantsWakeLock || !("wakeLock" in navigator)) return;
    let released = false;
    let sentinel: WakeLockSentinel | null = null;

    function acquire() {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((lock) => {
          if (released) {
            lock.release().catch(() => {});
            return;
          }
          sentinel = lock;
        })
        .catch(() => {});
    }

    acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", acquire);
      sentinel?.release().catch(() => {});
    };
  }, [wantsWakeLock]);

  const minimize = useCallback(() => setMinimized(true), []);
  const expand = useCallback(() => setMinimized(false), []);

  return (
    <CallSessionContext.Provider
      value={{
        session,
        minimized,
        dailyCall,
        setDailyCall,
        startSession,
        endSession,
        finishSession,
        hangUp,
        minimize,
        expand,
        reconnectingRef,
      }}
    >
      {children}
    </CallSessionContext.Provider>
  );
}

export function useCallSession() {
  const ctx = useContext(CallSessionContext);
  if (!ctx) throw new Error("useCallSession must be used within a CallSessionProvider");
  return ctx;
}
