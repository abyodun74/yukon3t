"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { MessageSquare, Phone, PhoneOff, Video } from "lucide-react";
import { Capacitor } from "@capacitor/core";
import { declineCallWithReply, getIncomingCall, getCallStatus, respondToCall } from "@/app/actions/calls";
import { useCallSession } from "@/lib/call-session";
import { noteStaleActionError, primeBuildCheckForCall, recoverStaleForCall, useReloadHold } from "@/lib/stale-build-client";
import { holdReload, looksLikeStaleServerActionError } from "@/lib/stale-build";
import { takeCallAcceptIntent } from "@/lib/stale-call-accept";
import { claimCallLaunchUrl } from "@/lib/call-launch-url";
import {
  OUT_OF_APP_ANSWER_RETRY_DELAY_MS,
  answerOutcome,
  createCallAnswerTracker,
  type AnswerOutcome,
} from "@/lib/call-answer-tracker";
import { createCallKitRingSync, planCallKitEnd } from "@/lib/callkit-ring-sync";
import { createNativeCallKitRingPort } from "@/lib/native-callkit";
import { currentCallDevice } from "@/lib/call-device";
import { prewarmCall, cancelPrewarm } from "@/lib/call-prewarm";
import { webRtcSupport } from "@/lib/webrtc-support";
import { reportWebRtcUnavailable } from "@/lib/webrtc-support-report";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { isCallOverStatus } from "@/lib/call-resilience";
import { endCallDurably } from "@/lib/end-call-durably";
import { RingtonePlayer, type RingtoneId } from "@/lib/ringtones";
import { beginCallMediaHold, endCallMediaHold } from "@/lib/video-playback-guard";
import { hapticNotification, hapticImpact } from "@/lib/haptics";
import { useCallsText } from "@/components/calls-text";
import { answeredCallLabel, callLabel, isPrivateCaller } from "@/lib/call-names";
import { aroundPlaceholder } from "@/lib/i18n/locales";
import { UserAvatar } from "@/components/user-link";
import { OverlayPortal, useOverlayZ } from "@/components/overlay-root";
import { CallUnsupportedNotice } from "@/components/call-unsupported-notice";
import { CallQuickReplyChips, CallQuickReplyPicker } from "@/components/call-quick-reply-picker";
import { offersQuickReply, type CallQuickReplyChoice } from "@/lib/call-quick-reply";
import { inAppRingOnScreen, inAppRingtoneAudible, systemRingFor, systemRingGivesWay } from "@/lib/incoming-call-surface";
import { closeCallPushNotifications, usePageVisible } from "@/lib/system-ring-client";
import { claimIncomingRingInApp, releaseIncomingRingInApp } from "@/lib/call-foreground-native";
import { sessionSwitch, useHasOngoingSession, useSessionSwitchState } from "@/lib/session-switch-instance";
import { CALL_PROMPT_TIMEOUT_MS } from "@/lib/session-switch";

type IncomingCall = {
  id: string;
  type: "AUDIO" | "VIDEO";
  // avatarUrl is null for a caller with no picture and for one announced as "Private call" (see call-avatar.ts).
  caller: { id: string; name: string | null; avatarUrl: string | null };
  // Both already minted/created at startCall time and present on the Call
  // row getIncomingCall() returns in full (see that action's own comment) —
  // just never read by this component until now. Nullable: a Call row
  // where calleeToken minting somehow failed at startCall time (see
  // schema.prisma's own comment on that column) falls back to minting on
  // accept the same way it always has, with no early prewarm to offer.
  roomUrl: string | null;
  calleeToken: string | null;
  // Not a fresh 1:1 call but a ring to join one already going (see
  // inviteToCall): `caller` is whoever added this user, and this is how
  // many other people are in it. 0 for an ordinary call.
  othersInCall: number;
  // A ring to join a call already going (see othersInCall), which can't be declined with a quick reply.
  invite?: boolean;
};

/**
 * "<inviter> + N" for a ring into a call with other people already in it. `someone` stands in for a caller with no
 * name; a hidden caller's stand-in is left as the server sent it, and worded where the label is shown (callLabel).
 */
function incomingCallLabel(call: IncomingCall, someone: string) {
  const name = call.caller.name ?? someone;
  return call.othersInCall > 0 ? `${name} + ${call.othersInCall}` : name;
}

type ActiveCall = { callId: string; roomUrl: string; token: string; type: "AUDIO" | "VIDEO"; callerName: string };

/** Mounted once, app-wide, for any signed-in user — subscribes for a ring the same way ChatThread subscribes for messages. */
export function IncomingCallListener({ currentUserId }: { currentUserId: string }) {
  const { t: calls } = useCallsText();
  const t = calls.incoming;
  // Read by acceptCall (below) for the name of a caller who has none: a ref, for the same reason as incomingRef.
  const someoneRef = useRef(calls.someone);
  useEffect(() => {
    someoneRef.current = calls.someone;
  });
  const [incoming, setIncoming] = useState<IncomingCall | null>(null);
  const [ringtone, setRingtone] = useState<RingtoneId>("CLASSIC");
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const { startSession, endSession, hangUp, session } = useCallSession();
  // The ring card sits on the incoming-call layer (src/lib/overlay-layers.ts): above every sheet, viewer and an active
  // call's own UI, portaled to the root overlay host.
  const ringZ = useOverlayZ("incomingCall");
  const sessionKeyRef = useRef<string | null>(null);
  useEffect(() => {
    sessionKeyRef.current = session?.key ?? null;
  });
  // Ringing counts as a call for stale-build reloads: the banner would come
  // back after one, but seconds late, on a call that only rings for so long.
  useReloadHold("call", incoming !== null);
  // The call whose answer is being sent: its ring is hidden and silent from the tap on, not from the server's reply.
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  useReloadHold("call", answeringId !== null);
  // "Message" (decline with a quick reply, src/lib/call-quick-reply.ts): the call whose reply panel is open, and the
  // call whose reply is being sent (its ring is hidden from the tap on, like an answer's).
  const [replyPickerId, setReplyPickerId] = useState<string | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  useReloadHold("call", replyingId !== null);
  const messageButtonRef = useRef<HTMLButtonElement>(null);

  const activeCallRef = useRef(activeCall);
  useEffect(() => {
    activeCallRef.current = activeCall;
  });

  // Read by acceptCall (below) to label the minimized call widget — a plain
  // dependency-array entry would recreate acceptCall on every realtime event.
  const incomingRef = useRef(incoming);
  useEffect(() => {
    incomingRef.current = incoming;
  });

  // Tracks the prewarm.ts key for a call this side has started joining
  // early (see the prewarm effect further down) but hasn't accepted yet —
  // cleared without cancelling once acceptCall adopts it (ownership passes
  // to DirectCallFrame, which looks itself up by the same key), or left
  // alone to be cancelled by that same effect's own cleanup wherever this
  // component gives up on the call first (declined, the caller hangs up/
  // cancels while still ringing, or this component unmounts mid-ring).
  const pendingPrewarmKeyRef = useRef<string | null>(null);

  // Calls being answered or just answered here, so a check that still finds them RINGING never puts up a second
  // Accept: CallKit's Accept (iOS) and the notification's Accept (Android) reach this page while it is also checking
  // for a ring, on a cold start and on every return from the background. See call-answer-tracker.ts.
  const [answers] = useState(createCallAnswerTracker);
  // An Accept (or Decline) the user gave on this page just before it had to reload onto a new build (it couldn't be
  // sent: see stale-call-accept.ts). Same user, same call, short expiry, read once. An Accept counts as one tapped
  // outside the ring, so the ring check below answers that call if, and only if, the server still has it ringing for
  // this user; a Decline is sent now and its ring isn't shown again. A layout effect, so it is noted before the mount
  // ring check (a passive effect) runs.
  const carriedDeclineRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const carried = takeCallAcceptIntent(currentUserId);
    if (carried?.action === "accept") answers.noteOutOfAppAnswer(carried.callId, carried.at);
    else if (carried?.action === "decline" && answers.noteOutOfAppDecline(carried.callId)) {
      answers.noteKept(carried.callId);
      carriedDeclineRef.current = carried.callId;
    }
  }, [answers, currentUserId]);
  // iOS: stops CallKit's ring when the call is answered or declined in the app, or is resolved anywhere else
  // (another device, the caller, the timeout). See callkit-ring-sync.ts.
  const [callKitRing] = useState(() =>
    createCallKitRingSync(createNativeCallKitRingPort(), {
      status: async (callId) => {
        const result = await getCallStatus(callId);
        return result.error ? null : result.status;
      },
      answeringHere: (callId) => answers.ringDecision(callId) !== "show",
    }),
  );
  // iOS: CallKit's End on a call answered here is a hang-up (hungUpOutOfApp). The call it ended, so endCall can tell
  // the server this device's CallKit call is already over; and calls whose End came while their answer was still on
  // its way, ended as soon as that answer lands.
  const callKitEndedIdRef = useRef<string | null>(null);
  const callKitHungUpRef = useRef(new Set<string>());
  const retryTimersRef = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = retryTimersRef.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  // Assigned below: checkIncoming needs acceptCall and the native drain, which are declared after it.
  const acceptCallRef = useRef<(callId: string, confirmed?: boolean) => Promise<void>>(async () => {});
  // "Keep current session" for a call the switch prompt asked about (assigned below, after declineCall).
  const keepCurrentRef = useRef<(callId: string) => Promise<void>>(async () => {});
  // An answer refused because this device can't run calls: its sentence stays up until dismissed.
  const [unsupportedNotice, setUnsupportedNotice] = useState(false);
  const callsTextRef = useRef(calls);
  useEffect(() => {
    callsTextRef.current = calls;
  });
  const syncNativeCallEventsRef = useRef<() => Promise<void>>(async () => {});

  const checkIncoming = useCallback(async () => {
    // iOS: a CallKit answer the live event didn't deliver (the page was suspended or not loaded yet when it was
    // tapped) is picked up here, before deciding whether this ring needs the in-app Accept at all.
    await syncNativeCallEventsRef.current();
    let fetched: Awaited<ReturnType<typeof getIncomingCall>>;
    try {
      fetched = await getIncomingCall();
    } catch (error) {
      // This page is a build behind (a deploy since it loaded): it can't even see a ring. Nothing says a call is
      // actually ringing (this check also runs on every return to the app), so only the ordinary, strict automatic
      // reload applies (every block, any typed text included); otherwise the "New version available" banner says
      // calls can't connect until a reload. The lenient call recovery is only for a real Accept / Decline.
      if (noteStaleActionError(error, { callsAffected: true })) return;
      throw error;
    }
    const { call, ringtone: userRingtone } = fetched;
    void callKitRing.reconcile(call?.id ?? null);
    // Ignore a response about the call this side is already in (it arrived after that call started). A different call
    // ringing during this one is shown: answering it asks to end this one first (session-switch.ts).
    if (call && activeCallRef.current?.callId === call.id) return;
    if (userRingtone) setRingtone(userRingtone);
    if (call) {
      const decision = answers.ringDecision(call.id);
      if (decision === "accept") {
        void acceptCallRef.current(call.id);
        return;
      }
      if (decision === "hide") return;
    }
    setIncoming(call as IncomingCall | null);
  }, [answers, callKitRing]);

  // Fires immediately on mount (in case a call is already ringing by the
  // time this component appears — a cold start from a push notification,
  // or the app just regaining focus) and again whenever a call just ended
  // (there could already be another one waiting) — ref indirection avoids
  // a "setState synchronously within an effect" lint false-positive for
  // what's actually an async fetch-then-setState, same pattern chat-thread's
  // own refetchRef uses.
  const checkIncomingRef = useRef(checkIncoming);
  useEffect(() => {
    checkIncomingRef.current = checkIncoming;
  });
  useEffect(() => {
    if (!activeCall) checkIncomingRef.current();
  }, [activeCall]);
  // The Decline carried across a reload (above), sent once from this build. The server ignores it unless that call is
  // still ringing for this user.
  useEffect(() => {
    const callId = carriedDeclineRef.current;
    if (!callId) return;
    carriedDeclineRef.current = null;
    void respondToCall(callId, false, currentCallDevice()).catch(() => null);
    void callKitRing.declinedHere(callId);
  }, [callKitRing]);

  // Replaces the old 5s ring poll — startCall publishes onto the callee's
  // own call:{userId} channel the instant a call is placed (see
  // REALTIME_CHANNELS.callSignal in actions/calls.ts). Its immediate resync on
  // every return to the foreground is also what drains a CallKit answer
  // tapped while the app was in the background (checkIncoming).
  // (The subscription itself is below, shared with the in-call status check: a second call can ring during this one.)

  // Fallback for the caller hanging up mid-call: normally that ejects us
  // from the Daily room, which fires CallFrame's "left-meeting" -> onLeave
  // below. But deleteCallRoom (daily.ts) is best-effort, so if that ejection
  // is delayed or never arrives, this catches the DB's Call.status flipping
  // to ENDED/MISSED independently and tears the call down locally. Replaces
  // the old 5s fallback poll — respondToCall/endCall publish onto this same
  // channel on every status change, so this fires instantly instead.
  const checkActiveCallStatus = useCallback(async () => {
    // iOS: CallKit's End (side button, lock screen) pressed while the page was suspended reaches it only through the
    // native queue. This check runs on every return to the foreground, so it drains that queue too: before this, the
    // queue was read only by the ring check, which never runs during a call, so the End was never acted on.
    await syncNativeCallEventsRef.current();
    const call = activeCallRef.current;
    if (!call) return;
    const result = await getCallStatus(call.callId);
    if (result.error) return;
    if (result.status === "ENDED" || result.status === "MISSED" || result.status === "DECLINED") {
      void callKitRing.left(call.callId);
      endSession();
      setActiveCall((current) => (current?.callId === call.callId ? null : current));
      return;
    }
    // iOS: CallKit may be ringing for this very call (its VoIP push arrived after the answer here), or for one
    // resolved elsewhere meanwhile. See callkit-ring-sync.ts.
    void callKitRing.reconcileDuringCall(call.callId);
  }, [endSession, callKitRing]);
  // A call the "end current session and answer?" prompt is asking about (session-switch.ts) that stopped ringing
  // meanwhile (the caller cancelled, it timed out, it was answered elsewhere): the prompt closes and the current
  // session is kept.
  const checkPromptedCall = useCallback(async () => {
    const key = sessionSwitch.pendingKey();
    if (!key?.startsWith("call:")) return;
    const result = await getCallStatus(key.slice("call:".length)).catch(() => null);
    if (result && !result.error && result.status !== "RINGING") sessionSwitch.arrivalGone(key);
  }, []);

  // One subscription to this user's call:{userId} signal for everything here: the call in progress (if any), a ring
  // (also during a call), and a prompted call going away.
  const onCallSignal = useCallback(async () => {
    if (activeCallRef.current) await checkActiveCallStatus();
    await checkIncoming();
    await checkPromptedCall();
  }, [checkActiveCallStatus, checkIncoming, checkPromptedCall]);
  useRealtimeEvent(REALTIME_CHANNELS.callSignal(currentUserId), "changed", onCallSignal, { resync: "immediate" });

  // Hands the fullscreen/minimizable UI off to the root-mounted
  // GlobalCallFrame the moment the call connects (see call-session.tsx).
  useEffect(() => {
    if (!activeCall) return;
    startSession({
      key: `call:${activeCall.callId}`,
      roomUrl: activeCall.roomUrl,
      token: activeCall.token,
      type: activeCall.type,
      renderer: "direct",
      label: activeCall.callerName,
      onLeave: () => {
        // Can now be reached with the network still down (a reconnect that
        // ran out of retries), so this keeps retrying after the call UI is
        // gone — see endCallDurably. If it never gets through, the other
        // side's own grace period, or failing that the stale-ACCEPTED sweep,
        // closes the row. For someone who was added to a call, the server
        // takes the same endCall as "I leave" and the call carries on. A
        // hang-up from CallKit's End says so: that CallKit call is already
        // over, and needs no cancel push.
        const endedByCallKit = callKitEndedIdRef.current === activeCall.callId;
        endCallDurably(activeCall.callId, endedByCallKit ? currentCallDevice({ callKitEnded: true }) : undefined);
        // iOS: an in-app hang-up ends CallKit's call for it right away (the green call indicator, the audio session),
        // rather than leaving it to the cancel push. Nothing to do when CallKit's own End is what hung up.
        if (!endedByCallKit) void callKitRing.left(activeCall.callId);
        setActiveCall(null);
      },
      isOver: async () => {
        const result = await getCallStatus(activeCall.callId);
        return result.error ? true : isCallOverStatus(result.status);
      },
      call: { callId: activeCall.callId, currentUserId, role: "callee" },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCall?.callId]);

  // Joins the Daily room — muted, nothing captured or sent (see
  // prewarmCall's `muted` option) — the moment we know a call is ringing,
  // instead of only starting to connect after Accept is tapped. Supersedes
  // the old "just warm the dynamic import" version of this effect: joining
  // already does that import as its own first step, so by the time
  // acceptCall's response comes back, DirectCallFrame can adopt an
  // already-connected call object instead of starting the
  // import+createCallObject+join sequence from scratch. Needs roomUrl/
  // calleeToken, which getIncomingCall() already returns ahead of Accept
  // (see Call.calleeToken's own schema comment) — previously unused here.
  //
  // The cleanup below is what actually tears a never-accepted prewarm back
  // down — it fires whenever `incoming` changes away from this call for
  // ANY reason (declined, the caller hangs up/cancels while still ringing,
  // or this component unmounts), except when acceptCall has already
  // cleared pendingPrewarmKeyRef to hand ownership to DirectCallFrame
  // first, in which case the guard below correctly does nothing.
  //
  // Not while another session is going (a call, a live stream, a Collab or voice room, this user's own outgoing
  // ring): answering then asks to end that session first, and nothing may touch Daily's one instance slot (or the
  // network) for the ring until the user has chosen. Once that session is gone the prewarm may start.
  const busy = useHasOngoingSession();
  useEffect(() => {
    if (busy || !incoming?.roomUrl || !incoming.calleeToken) return;
    // A device that can't run WebRTC (src/lib/webrtc-support.ts) could only fail the prewarm: skip it. The ring card
    // below says why it can't answer; this is only where it is reported (once per ring).
    if (!webRtcSupport().supported) {
      reportWebRtcUnavailable("ring");
      return;
    }
    const key = `call:${incoming.id}`;
    prewarmCall(key, { roomUrl: incoming.roomUrl, token: incoming.calleeToken, type: incoming.type, muted: true });
    pendingPrewarmKeyRef.current = key;
    return () => {
      if (pendingPrewarmKeyRef.current === key) {
        cancelPrewarm(key);
        pendingPrewarmKeyRef.current = null;
      }
    };
  }, [busy, incoming?.id, incoming?.roomUrl, incoming?.calleeToken, incoming?.type]);

  // Plays the callee's chosen ringtone on loop for as long as a call is
  // actually ringing, and stops the moment it isn't — accepted, declined,
  // hung up by the caller, or this component unmounts.
  const playerRef = useRef<RingtonePlayer | null>(null);
  // Quiet while the reply panel is open, as on a phone: the call still rings for the caller until a reply is sent.
  // Quiet too while the "end current session and answer?" prompt is open for it: the user has already picked up.
  const switchState = useSessionSwitchState();
  const promptedCallId =
    (switchState.phase === "asking" || switchState.phase === "leaving") && switchState.arrival.key.startsWith("call:")
      ? switchState.arrival.key.slice("call:".length)
      : null;
  // A stale-build reload would lose the question (and, while leaving, the answer that follows it).
  useReloadHold("call", promptedCallId !== null);
  // Android: quiet while the app is out of sight, where the native ring takes over (incoming-call-surface.ts).
  const pageVisible = usePageVisible();
  const ringtoneAudible = inAppRingtoneAudible({ ring: systemRingFor(Capacitor.getPlatform()), pageVisible });
  const ringingId =
    ringtoneAudible &&
    incoming &&
    incoming.id !== answeringId &&
    incoming.id !== replyPickerId &&
    incoming.id !== replyingId &&
    incoming.id !== promptedCallId
      ? incoming.id
      : null;
  useEffect(() => {
    if (!ringingId) return undefined;
    if (!playerRef.current) playerRef.current = new RingtonePlayer();
    playerRef.current.start(ringtone);
    return () => {
      playerRef.current?.stop();
    };
    // Keyed on the ringing call's id, not incoming itself — a fresh object
    // can come back from a re-check even when it's the same ringing call,
    // and restarting the loop then would glitch the audio.
  }, [ringingId, ringtone]);

  // Pauses every video and audio playing in the app (feed, Muse, Stories, chat voice/video messages, comments...) the
  // moment a call (1:1 or group) starts ringing, so nothing competes with the ringtone, and keeps anything from
  // starting on its own while it rings. Declined, missed or cancelled: the hold ends here and what was playing plays
  // again. Answered: this hold carries on for as long as the answered call is this listener's (activeCall), so there is
  // no gap between the ring ending and CallSessionProvider's own hold starting (React runs this cleanup before the
  // effect that starts the session); both end with the call (video-playback-guard.ts counts the holds).
  const holdsMedia = Boolean(incoming) || activeCall !== null;
  useEffect(() => {
    if (!holdsMedia) return;
    beginCallMediaHold();
    return () => {
      endCallMediaHold();
    };
  }, [holdsMedia]);

  // Callable by callId directly (not just from `incoming` state) so the
  // notification-tap deep-link handler below can accept/decline a call this
  // component's own subscription hasn't necessarily caught up to yet.
  // Answers each call once however many paths ask (in-app button, CallKit's
  // live event, its pending queue, the ring check's auto-accept); the server
  // still guards the RINGING -> ACCEPTED write on its own.
  //
  // Every answer comes through here, so this is where an answer during another session (a call, a live stream, a
  // Collab or voice room, this user's own outgoing ring) stops to ask "Do you want to end current session and
  // answer?" (session-switch.ts) instead of replacing that session. `confirmed`: the user chose "End and answer" and
  // every other session is gone.
  const acceptCall = useCallback(async (callId: string, confirmed = false) => {
    // Every answer on this device comes through here (the ring card, CallKit / the Android notification, a ring
    // check's auto-accept, the stale-build re-accept). A device without WebRTC (src/lib/webrtc-support.ts) could only
    // put the caller on a call that never connects, so it declines instead, exactly like "Keep current" (declined
    // everywhere, CallKit included, and not auto-answered again), and says why. The caller sees an ordinary decline.
    if (!webRtcSupport().supported) {
      reportWebRtcUnavailable("answer");
      setUnsupportedNotice(true);
      void keepCurrentRef.current(callId);
      return;
    }
    if (!confirmed && activeCallRef.current?.callId !== callId) {
      const ring = incomingRef.current?.id === callId ? incomingRef.current : null;
      const verdict = sessionSwitch.arrive({
        key: `call:${callId}`,
        kind: "call",
        name: ring ? callLabel(incomingCallLabel(ring, someoneRef.current), callsTextRef.current) : null,
        video: ring?.type === "VIDEO",
        stillAnswerable: async () => {
          const result = await getCallStatus(callId);
          return result.error ? null : result.status === "RINGING";
        },
        // Keep current: declined exactly like Decline, so the caller isn't left ringing.
        keep: () => keepCurrentRef.current(callId),
        join: () => acceptCallRef.current(callId, true),
        expiresInMs: CALL_PROMPT_TIMEOUT_MS,
      });
      if (verdict !== "proceed") return;
    }
    if (!answers.begin(callId)) return;
    setAnsweringId(callId);
    const ringLabel =
      incomingRef.current?.id === callId ? incomingCallLabel(incomingRef.current, someoneRef.current) : null;
    // A stale-build reload mid-answer would lose the reply (room and token)
    // while the server has already marked the call ACCEPTED. Taken right
    // away (the useReloadHold below only starts once this state commits),
    // and kept a moment past the reply, until that hold and the call
    // session's own have taken over.
    const release = holdReload("call");
    // While the answer itself is on its way it also counts as work in flight, so the "New version available" banner
    // can't reload over it (a ringing call alone it may: the ring comes back after the reload). Released the moment
    // the answer settles, before any stale-build recovery below looks at the page.
    const releaseInFlight = holdReload("work");
    let result: Awaited<ReturnType<typeof respondToCall>> | null;
    let staleAnswer = false;
    try {
      result = await respondToCall(callId, true, currentCallDevice());
    } catch (error) {
      result = null;
      // "Server Action not found": this page is a build behind and no retry can ever get through.
      staleAnswer = looksLikeStaleServerActionError(error);
    } finally {
      releaseInFlight();
      setTimeout(release, 1_000);
    }
    let outcome: AnswerOutcome = answerOutcome(result);
    if (staleAnswer && !callKitHungUpRef.current.has(callId)) {
      // Reload onto the new build and answer this same call there (stale-call-accept.ts), when nothing else would be
      // lost or interrupted; never retried into the ring timeout. The check is short and fails open: not known to be
      // stale means the ordinary failure path below, exactly as before.
      const recovery = await recoverStaleForCall({ userId: currentUserId, acceptCallId: callId, actionFailed: true });
      // The page is going away; its ring stays hidden until then (the call keeps ringing on the server).
      if (recovery === "reloading") return;
      // Stale but not reloadable now: give the ring back, no retries; the banner explains and offers the reload.
      if (recovery === "blocked" || recovery === "skipped") outcome = "stale";
    }
    const followUp = answers.finish(callId, outcome);
    setAnsweringId((current) => (current === callId ? null : current));
    if (callKitHungUpRef.current.delete(callId)) {
      // CallKit's End was pressed while this answer was on its way: the user hung up. Its CallKit call is over.
      const device = currentCallDevice({ callKitEnded: true });
      if (outcome === "connected") endCallDurably(callId, device);
      else if (outcome === "failed") void respondToCall(callId, false, device).catch(() => {});
      setIncoming((current) => (current?.id === callId ? null : current));
      return;
    }
    if (outcome === "refused") {
      void callKitRing.settle(callId);
      setIncoming((current) => (current?.id === callId ? null : current));
      return;
    }
    if (!result || result.error || !("roomUrl" in result) || !result.roomUrl || !result.token) {
      if (followUp === "retry") {
        const timer = setTimeout(() => {
          retryTimersRef.current.delete(timer);
          void acceptCallRef.current(callId);
        }, OUT_OF_APP_ANSWER_RETRY_DELAY_MS);
        retryTimersRef.current.add(timer);
      } else if (followUp === "show") {
        void checkIncomingRef.current();
      }
      return;
    }
    // The in-app ring isn't loaded yet when this is an Accept from the notification or CallKit (a cold start, or
    // the phone was locked): the name then comes from respondToCall, masked like the ring, so a hidden caller stays
    // "Private call" and everyone else is named rather than "Someone".
    const callerName = answeredCallLabel(
      ringLabel,
      "callerName" in result ? result.callerName : undefined,
      someoneRef.current,
    );
    // Ownership of any prewarmed join for this exact call transfers to
    // DirectCallFrame now (it looks itself up by this same `call:${callId}`
    // key, via the `key` passed to startSession below) — only clear the
    // ref when it's actually this call's own prewarm, never a different
    // one that happens to still be pending (shouldn't happen given "one
    // RINGING call at a time", but this is cheap insurance against ever
    // orphaning a different call's prewarmed, connected-but-unadopted Daily
    // call object). The prewarm effect's own cleanup is what would
    // otherwise cancel it once `incoming` changes below — clearing the ref
    // first is what makes that cleanup correctly do nothing here.
    if (pendingPrewarmKeyRef.current === `call:${callId}`) {
      pendingPrewarmKeyRef.current = null;
    }
    void callKitRing.answeredHere(callId);
    const next = { callId, roomUrl: result.roomUrl, token: result.token, type: result.type, callerName };
    // Set now, not on the next render: a CallKit End arriving in between must find the call it hangs up.
    activeCallRef.current = next;
    setActiveCall(next);
    setIncoming((current) => (current?.id === callId ? null : current));
  }, [answers, callKitRing, currentUserId]);

  // Layout effects, so both refs are set before the mount ring check (a
  // passive effect further up) first reads them.
  useLayoutEffect(() => {
    acceptCallRef.current = acceptCall;
  });

  const declineCall = useCallback(async (callId: string) => {
    // In flight for the banner's sake, as for an answer (acceptCall).
    const releaseInFlight = holdReload("work");
    try {
      await respondToCall(callId, false, currentCallDevice());
    } catch (error) {
      if (!looksLikeStaleServerActionError(error)) throw error;
      // A page a build behind can't send the decline. The user still declined: the ring stops here and in CallKit, and
      // when nothing would be lost the page reloads carrying the decline, which the new build then sends (so the ring
      // doesn't come back). Otherwise the call rings out on the server (missed) and the banner explains.
      void recoverStaleForCall({ userId: currentUserId, acceptCallId: callId, carryAction: "decline", actionFailed: true });
    } finally {
      releaseInFlight();
    }
    void callKitRing.declinedHere(callId);
    setIncoming((current) => (current?.id === callId ? null : current));
  }, [callKitRing, currentUserId]);

  // "Keep current session" (or the prompt dismissed / timed out) for a call answered during another session: the
  // call is declined exactly like Decline (it stops ringing everywhere, CallKit included, and the caller is told), and
  // an Accept from outside the app no longer auto-answers it. The current session is not touched.
  const keepCurrent = useCallback(
    async (callId: string) => {
      answers.noteKept(callId);
      await declineCall(callId).catch(() => {});
    },
    [answers, declineCall],
  );
  useLayoutEffect(() => {
    keepCurrentRef.current = keepCurrent;
  });

  // Declines with a quick reply: the call stops ringing everywhere exactly as for Decline, and the caller is shown the
  // reply and sent it as a chat message (declineCallWithReply). Refused before anything was declined (a block, a locked
  // hidden chat, a failed request): a plain decline instead, so the tap still declines. Already answered, cancelled
  // or timed out: nothing is sent and the ring is settled like any call resolved elsewhere.
  const declineWithReply = useCallback(
    async (callId: string, reply: CallQuickReplyChoice) => {
      setReplyingId(callId);
      // In flight for the banner's sake, as for an answer (acceptCall).
      const releaseInFlight = holdReload("work");
      let result: Awaited<ReturnType<typeof declineCallWithReply>> | null;
      try {
        result = await declineCallWithReply({ callId, reply }, currentCallDevice());
      } catch {
        result = null;
      } finally {
        releaseInFlight();
      }
      if (result?.error === "not_ringing") {
        void callKitRing.settle(callId);
      } else {
        if (!result || result.error !== null) {
          await respondToCall(callId, false, currentCallDevice()).catch(() => null);
        }
        void callKitRing.declinedHere(callId);
      }
      setReplyPickerId((current) => (current === callId ? null : current));
      setReplyingId((current) => (current === callId ? null : current));
      setIncoming((current) => (current?.id === callId ? null : current));
    },
    [callKitRing],
  );

  // An Accept or Decline tapped outside the app: CallKit on iOS, the
  // incoming-call notification on Android.
  const answeredOutOfApp = useCallback(
    (callId: string) => {
      // Already in this call (a late repeat of its answer, e.g. from the native queue drained during the call).
      if (activeCallRef.current?.callId === callId) return;
      if (answers.noteOutOfAppAnswer(callId)) void acceptCall(callId);
    },
    [answers, acceptCall],
  );
  const declinedOutOfApp = useCallback(
    (callId: string) => {
      if (answers.noteOutOfAppDecline(callId)) void declineCall(callId);
    },
    [answers, declineCall],
  );

  // iOS: CallKit's End (side button, lock screen, system call UI) on a call
  // answered on this device. The native side ends its CallKit call and audio
  // session itself; this leaves the room and ends the call server-side the
  // same way the in-call Hang up button does. Builds before callEnded report
  // that End as callDeclined, which stays decline-only (see below).
  const hungUpOutOfApp = useCallback(
    (callId: string) => {
      const plan = planCallKitEnd(callId, activeCallRef.current?.callId ?? null, answers.ringDecision(callId));
      if (plan === "afterAnswer") callKitHungUpRef.current.add(callId);
      if (plan !== "hangUp") return;
      callKitEndedIdRef.current = callId;
      if (sessionKeyRef.current === `call:${callId}`) {
        hangUp();
        return;
      }
      // Answered a moment ago, before the call UI took over.
      endCallDurably(callId, currentCallDevice({ callKitEnded: true }));
      setActiveCall((current) => (current?.callId === callId ? null : current));
    },
    [answers, hangUp],
  );

  // iOS: CallKit queues every Accept/Decline natively as well as firing it as
  // a live event (NativeCallManager.swift), because the event is lost when
  // the page isn't listening: not loaded yet on a cold start, or suspended
  // while the app is in the background or the phone is locked. Drained
  // before every ring check, so opening the app after answering on CallKit
  // goes straight into the call instead of showing the in-app Accept.
  const syncNativeCallEvents = useCallback(async () => {
    if (Capacitor.getPlatform() !== "ios") return;
    const { NativeCallKit } = await import("@/lib/native-callkit");
    const pending = await NativeCallKit.getPendingCallEvents().catch(() => null);
    pending?.answered.forEach(answeredOutOfApp);
    pending?.declined.forEach(declinedOutOfApp);
    pending?.ended?.forEach(hungUpOutOfApp);
  }, [answeredOutOfApp, declinedOutOfApp, hungUpOutOfApp]);
  useLayoutEffect(() => {
    syncNativeCallEventsRef.current = syncNativeCallEvents;
  });

  // Haptics live in these two in-app-button wrappers, not acceptCall/
  // declineCall themselves — those are shared with the CallKit/Android
  // notification-tap/deep-link paths below, where the OS's own native
  // Accept/Decline UI already provides its own system feedback; firing
  // ours there too would double up on top of it.
  async function accept() {
    hapticNotification("success");
    if (incoming) await acceptCall(incoming.id);
  }

  async function decline() {
    hapticImpact("light");
    if (incoming) await declineCall(incoming.id);
  }

  function openReplies() {
    hapticImpact("light");
    if (incoming) setReplyPickerId(incoming.id);
  }

  function closeReplies() {
    setReplyPickerId(null);
    // The panel replaced the buttons: focus goes back to "Message" once they are drawn again.
    requestAnimationFrame(() => messageButtonRef.current?.focus({ preventScroll: true }));
  }

  async function sendReply(reply: CallQuickReplyChoice) {
    hapticImpact("light");
    if (incoming) await declineWithReply(incoming.id, reply);
  }

  // The call whose ring card is drawn, and the one on screen (drawn and the page visible). While the card is on screen
  // the system ring gives way to it where the platform allows it (incoming-call-surface.ts). Android: the native ring
  // is silenced or never raised while the app is in the foreground (and comes back if the app is left while it still
  // rings). Browser: the call's web push is closed. iOS: CallKit is left alone, so its Accept / Decline keep answering
  // / declining the call (the CallKit listeners below), and a tap there closes this card.
  const cardCallId =
    incoming && incoming.id !== activeCall?.callId && incoming.id !== answeringId && incoming.id !== replyingId
      ? incoming.id
      : null;
  const onScreenCallId = inAppRingOnScreen({ cardCallId, pageVisible });
  // A call is ringing: find out now (in the background, never in the way of Accept) whether this page is a build
  // behind, so an Accept that then can't be sent recovers at once (stale-build-client.ts).
  useEffect(() => {
    if (cardCallId) primeBuildCheckForCall();
  }, [cardCallId]);
  useEffect(() => {
    if (!onScreenCallId) return;
    const ring = systemRingFor(Capacitor.getPlatform());
    if (!systemRingGivesWay(ring)) return;
    if (ring === "androidRing") claimIncomingRingInApp(onScreenCallId);
    else void closeCallPushNotifications(onScreenCallId);
  }, [onScreenCallId]);
  // The card is gone (answered, declined, replied to, or the ring is over): Android never raises that ring again, and
  // a browser closes its push.
  useEffect(() => {
    if (!cardCallId) return undefined;
    return () => {
      const ring = systemRingFor(Capacitor.getPlatform());
      if (ring === "androidRing") releaseIncomingRingInApp(cardCallId);
      else if (ring === "browserNotification") void closeCallPushNotifications(cardCallId);
    };
  }, [cardCallId]);

  // Native Android only: the incoming-call notification (CallMessagingService,
  // native side) opens yukon3t://call?callId=...&action=accept|decline|reply when
  // its Accept/Decline/Message actions are tapped — this is what lets a call raised
  // while the phone was asleep/backgrounded actually be answered/declined,
  // routed through the same respondToCall flow the in-app buttons use.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;
    let listener: { remove: () => void } | undefined;

    function handleUrl(url: string | undefined, fromLaunch: boolean) {
      if (!url) return;
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return;
      }
      if (parsed.protocol !== "yukon3t:" || parsed.hostname !== "call") return;
      const callId = parsed.searchParams.get("callId");
      const action = parsed.searchParams.get("action");
      if (!callId) return;
      // getLaunchUrl() returns the same start intent on every page load (a stale-build reload included) and every
      // re-run of this effect: act on it once per app session, and not at all when that can't be remembered
      // (call-launch-url.ts). A carried Accept across a stale-build reload is handled by stale-call-accept.ts instead.
      if (fromLaunch && !claimCallLaunchUrl(url)) return;
      if (action === "accept") answeredOutOfApp(callId);
      else if (action === "decline") declinedOutOfApp(callId);
      // The ringing notification's Message action: the native ring stops (MainActivity) and the call keeps ringing for
      // the caller; this opens the in-app ring with its reply panel once that ring is loaded.
      else if (action === "reply") setReplyPickerId(callId);
      // No action (notification body tap) — just foregrounding the app is
      // enough; the mount-check above picks up the ringing banner.
    }

    (async () => {
      const { App } = await import("@capacitor/app");
      if (cancelled) return;
      // Cold start: the app was launched by the notification tap, so
      // appUrlOpen (below) never fires for this original launch intent —
      // getLaunchUrl() is what surfaces it instead.
      const launch = await App.getLaunchUrl().catch(() => undefined);
      if (!cancelled) handleUrl(launch?.url, true);
      // Warm start: app already running, singleTask launch mode routes the
      // tap through onNewIntent, which the plugin surfaces as this event.
      listener = await App.addListener("appUrlOpen", (event) => {
        handleUrl(event.url, false);
      });
    })();

    return () => {
      cancelled = true;
      listener?.remove();
    };
  }, [answeredOutOfApp, declinedOutOfApp]);

  // iOS only: CallKit's native Accept/Decline buttons (shown even while the
  // app is fully terminated, via PushKit — see NativeCallKitPlugin.swift)
  // report straight to the OS, not to this component, so this is what
  // routes that outcome back into the exact same respondToCall flow the
  // in-app buttons and Android's notification-tap deep link above already
  // use. These live events only arrive while the page is running; an answer
  // tapped while it wasn't comes from the native queue, drained before every
  // ring check (syncNativeCallEvents). iOS doesn't bring the app forward
  // after an audio call is answered (the system call screen stays up until
  // the user opens the app); opening it is what the drain is for.
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios") return undefined;
    let cancelled = false;
    let answeredListener: { remove: () => void } | undefined;
    let declinedListener: { remove: () => void } | undefined;
    let endedListener: { remove: () => void } | undefined;

    (async () => {
      const { NativeCallKit } = await import("@/lib/native-callkit");
      if (cancelled) return;
      answeredListener = await NativeCallKit.addListener("callAnswered", (event) => {
        answeredOutOfApp(event.callId);
        // The same answer also sits in the native queue; consume it now so a
        // later drain can't replay it into a re-invite to the same call.
        void syncNativeCallEvents();
      });
      declinedListener = await NativeCallKit.addListener("callDeclined", (event) => {
        // The decline path only, even when this is the call already in
        // progress (where respondToCall no-ops: it only acts on a RINGING
        // call). Builds before callEnded report a mid-call CallKit End this
        // way too, but they also leave CallKit ringing after an in-app
        // answer, so a callDeclined for the call in progress can be the user
        // dismissing that stale ring: never a hang-up.
        declinedOutOfApp(event.callId);
        void syncNativeCallEvents();
      });
      endedListener = await NativeCallKit.addListener("callEnded", (event) => {
        hungUpOutOfApp(event.callId);
        void syncNativeCallEvents();
      });
      // An answer tapped between the mount ring check's drain and the
      // listeners attaching reached neither.
      if (!cancelled) await syncNativeCallEvents();
    })();

    return () => {
      cancelled = true;
      answeredListener?.remove();
      declinedListener?.remove();
      endedListener?.remove();
    };
  }, [answeredOutOfApp, declinedOutOfApp, hungUpOutOfApp, syncNativeCallEvents]);

  // Once active, the call itself renders via the root-mounted GlobalCallFrame
  // (see the startSession effect above). Another call ringing during it still gets its card (above the call UI):
  // answering it asks to end this one first (session-switch.ts). Nothing to answer while this call's answer is
  // already on its way.
  if (!incoming || incoming.id === activeCall?.callId || incoming.id === answeringId || incoming.id === replyingId) {
    if (!unsupportedNotice) return null;
    // An Accept from outside the app (CallKit, the notification) on a device that can't run calls: declined, and why.
    return (
      <CallUnsupportedNotice
        text={calls.direct.errors.unsupported}
        okLabel={calls.switchPrompt.ok}
        z={ringZ}
        onDismiss={() => setUnsupportedNotice(false)}
      />
    );
  }

  // One sentence per kind of ring, the caller's name in bold wherever that language puts it. A caller whose chat
  // the reader has hidden is shown as the app's stand-in for the name, in a sentence worded for it.
  const isGroupRing = incoming.othersInCall > 0;
  const isVideo = incoming.type === "VIDEO";
  const shownName = callLabel(incoming.caller.name, calls);
  const sentence =
    !isGroupRing && isPrivateCaller(incoming.caller.name)
      ? isVideo
        ? t.callingPrivateVideo
        : t.callingPrivate
      : isGroupRing
        ? isVideo
          ? t.callingGroupVideo
          : t.callingGroup
        : isVideo
          ? t.callingVideo
          : t.calling;
  const [beforeName, afterName] = aroundPlaceholder(sentence, "name");
  const canReply = offersQuickReply({
    invite: Boolean(incoming.invite),
    privateCaller: isPrivateCaller(incoming.caller.name),
  });
  const repliesOpen = canReply && replyPickerId === incoming.id;
  // No WebRTC in this web view (Lockdown Mode): Accept could only lead to a call that never connects, so the card
  // says why instead and keeps Decline / Message. Mirrors daily-js's own two presence checks only (webrtc-support.ts),
  // so it never hides Accept on a device that can run calls. An Accept from CallKit or the notification still lands
  // on DirectCallFrame, which shows the same sentence.
  const callsUnsupported = !webRtcSupport().supported;

  return (
    <OverlayPortal z={ringZ}>
    <div
      className="fixed inset-x-0 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] mx-auto w-fit rounded-xl border border-line bg-surface p-4 shadow-lg"
      style={{ zIndex: ringZ }}
      role="group"
      aria-label={t.label}
    >
      {/* role="alert": an incoming call is the one thing here worth
          interrupting a screen reader for — without it the banner appears
          silently and the call rings out unanswered. */}
      <div className="flex items-center gap-3">
        <UserAvatar
          avatarUrl={incoming.caller.avatarUrl}
          name={isPrivateCaller(incoming.caller.name) ? null : incoming.caller.name}
          size={40}
        />
        <p role="alert" className="text-sm">
          {beforeName}
          <bdi className="font-semibold">{isGroupRing ? `${shownName} + ${incoming.othersInCall}` : shownName}</bdi>
          {afterName}
        </p>
      </div>
      {repliesOpen ? (
        <CallQuickReplyPicker text={calls.quickReply} onPick={(reply) => void sendReply(reply)} onBack={closeReplies} />
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={decline}
            className="flex items-center gap-1.5 rounded-lg bg-danger px-4 py-2.5 text-sm font-medium text-white transition-transform active:scale-[0.95]"
          >
            <PhoneOff size={16} /> {t.decline}
          </button>
          {canReply && (
            <button
              ref={messageButtonRef}
              type="button"
              onClick={openReplies}
              aria-label={t.messageLabel}
              className="flex items-center gap-1.5 rounded-lg border border-line px-4 py-2.5 text-sm font-medium transition-transform hover:border-accent hover:text-accent active:scale-[0.95]"
            >
              <MessageSquare size={16} aria-hidden /> {t.message}
            </button>
          )}
          {!callsUnsupported && (
            <button
              type="button"
              onClick={accept}
              className="flex items-center gap-1.5 rounded-lg bg-success px-4 py-2.5 text-sm font-medium text-white transition-transform active:scale-[0.95]"
            >
              {incoming.type === "VIDEO" ? <Video size={16} /> : <Phone size={16} />} {t.accept}
            </button>
          )}
        </div>
      )}
      {callsUnsupported && <p className="mt-3 max-w-xs text-sm text-danger">{calls.direct.errors.unsupported}</p>}
      {/* The replies right on the card: one tap declines and sends it (Message still opens the full list with a reply
          of your own). */}
      {canReply && !repliesOpen && (
        <CallQuickReplyChips text={calls.quickReply} onPick={(reply) => void sendReply(reply)} />
      )}
    </div>
    </OverlayPortal>
  );
}
