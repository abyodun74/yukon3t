"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic, MicOff, ScreenShare, ScreenShareOff, Video, VideoOff } from "lucide-react";
import type { DailyCall, DailyEventObjectRecordingStarted, DailyParticipant } from "@daily-co/daily-js";
import { useCallsText } from "@/components/calls-text";
import { format } from "@/lib/i18n/locales";
import { createCallObjectWhenReady, trackDailyDestroy } from "@/lib/call-prewarm";
import { isWebRtcUnavailable } from "@/lib/webrtc-support";
import { reportWebRtcUnavailable } from "@/lib/webrtc-support-report";
import { trackIsOn } from "@/lib/daily-tracks";
import { stageGrid, stageQuality } from "@/lib/live-stage";
import { useScreenShareFailure, useScreenShareSupport } from "@/lib/use-screen-share-support";

const LANDSCAPE_QUERY = "(orientation: landscape)";
function subscribeOrientation(onChange: () => void) {
  const query = window.matchMedia(LANDSCAPE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
/** Whether the screen is wider than tall (a rotated phone, a desktop window), for the stage grid's shape. */
function useLandscape() {
  return useSyncExternalStore(
    subscribeOrientation,
    () => window.matchMedia(LANDSCAPE_QUERY).matches,
    () => false,
  );
}

/**
 * Renders live streams' video with an in-app CSS grid instead of Daily's
 * Prebuilt iframe (see CallFrame, still used for regular calls). Two things
 * Prebuilt does internally turned out to be the root cause of the
 * split-screen bug and the "guest's camera never turns on" bug documented
 * throughout live-stream-room.tsx:
 *  1. activeSpeakerMode only exists in Prebuilt — on a plain call-object
 *     instance (createCallObject(), used here instead of createFrame())
 *     Daily's own docs say it always reports false. There's nothing to
 *     toggle or lose on reconnect because there's no such setting on this
 *     kind of instance at all — every broadcasting participant just gets an
 *     equally-sized tile below, always.
 *  2. Prebuilt's "you're joining as a viewer, camera/mic off" welcome
 *     screen (the whole reason live-stream-room.tsx reconnects with a fresh
 *     is_owner token when a stage request is approved) is Prebuilt UI
 *     chrome too — it doesn't exist here, so an approved guest's tile just
 *     shows their camera the moment Daily actually lets them send.
 * The reconnect-on-approval effect in live-stream-room.tsx still works
 * unchanged (dailyCall's event/participant API is identical whether the
 * instance came from createFrame() or createCallObject()).
 */
export function LiveVideoFrame({
  roomUrl,
  token,
  isHost,
  onLeave,
  onCallObject,
  onRecordingChange,
}: {
  roomUrl: string;
  token: string;
  /** Only the actual stream host gets a mute/unmute control over each other broadcaster's tile (see ParticipantTile) — an approved guest/co-host also holds an owner-level Daily token (daily.ts's createMeetingToken) but isn't the host this is scoped to. */
  isHost?: boolean;
  onLeave: () => void;
  onCallObject?: (call: DailyCall | null) => void;
  /** `recordingId` is Daily's own id for the recording that just started (DailyEventObjectRecordingStarted.recordingId) — what the "Record & Post" flow needs to tell the server which recording to auto-post. Undefined on stop: that event carries no such field. */
  onRecordingChange?: (recording: boolean, recordingId?: string) => void;
}) {
  const { t: calls } = useCallsText();
  const controls = calls.controls;
  const callRef = useRef<DailyCall | null>(null);
  // The same call object as callRef, as state, for useScreenShareFailure's event subscription.
  const [callObject, setCallObject] = useState<DailyCall | null>(null);
  const [participants, setParticipants] = useState<DailyParticipant[]>([]);
  // join() rejecting (bad token, expired room, network drop) previously had
  // nowhere to go — CallFrame's own join() call has the same gap, but
  // there the Prebuilt iframe at least shows Daily's own error UI; here
  // there's no fallback UI at all, so an uncaught rejection would otherwise
  // leave the "Connecting…" placeholder up forever with no visible cause.
  // "unsupported": this web view has no WebRTC (Lockdown Mode, src/lib/webrtc-support.ts), worded as such.
  const [joinError, setJoinError] = useState<"join" | "unsupported" | null>(null);

  useEffect(() => {
    let cancelled = false;
    let call: DailyCall | null = null;
    let handleRecordingStarted: ((ev?: DailyEventObjectRecordingStarted) => void) | null = null;
    let handleRecordingStopped: (() => void) | null = null;

    function refreshParticipants() {
      if (!call) return;
      setParticipants(Object.values(call.participants()));
    }

    // Dynamic import, not a static one — same reasoning as CallFrame: this
    // package touches browser globals at module load, so it must never be
    // evaluated during SSR of this "use client" component's initial
    // server-rendered pass.
    import("@daily-co/daily-js").then(async ({ default: DailyIframe }) => {
      if (cancelled) return;

      // No container/iframe — createCallObject() (not createFrame()) is
      // Daily's "custom UI" mode: it drives the same underlying call but
      // renders nothing of its own, which is the whole point here.
      // createCallObjectWhenReady (call-prewarm.ts) first waits for the
      // previous instance's tracked destroy to finish: moving from one live
      // stream straight into another (a new roomUrl/token on this same
      // frame) tears the old room down in this effect's cleanup, and
      // daily-js refuses a second instance until that destroy completes. It
      // also evicts a leftover Home-feed preview, since the person is now
      // in a room, and creates with avoidEval: true (this app's CSP never
      // allows 'unsafe-eval').
      let created: DailyCall | null;
      try {
        created = await createCallObjectWhenReady(DailyIframe, () => cancelled);
      } catch (err) {
        if (cancelled) return;
        if (isWebRtcUnavailable(err)) {
          reportWebRtcUnavailable("live");
          setJoinError("unsupported");
          return;
        }
        console.error("Daily call object create failed:", err);
        setJoinError("join");
        return;
      }
      if (!created || cancelled) {
        if (created) void trackDailyDestroy(created.destroy());
        return;
      }
      call = created;
      callRef.current = call;
      setCallObject(call);

      call.on("participant-joined", refreshParticipants);
      call.on("participant-updated", refreshParticipants);
      call.on("participant-left", refreshParticipants);
      call.on("left-meeting", onLeave);

      handleRecordingStarted = (ev) => onRecordingChange?.(true, ev?.recordingId);
      handleRecordingStopped = () => onRecordingChange?.(false);
      call.on("recording-started", handleRecordingStarted);
      call.on("recording-stopped", handleRecordingStopped);

      call
        .join({ url: roomUrl, token })
        .then(() => {
          if (cancelled) return;
          refreshParticipants();
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // A clean, fixed message — not err.message — regardless of what
          // Daily's SDK actually threw.
          console.error("Daily call join failed:", err);
          setJoinError("join");
        });

      onCallObject?.(call);
    });

    return () => {
      cancelled = true;
      const c = callRef.current;
      if (c) {
        c.off("participant-joined", refreshParticipants);
        c.off("participant-updated", refreshParticipants);
        c.off("participant-left", refreshParticipants);
        c.off("left-meeting", onLeave);
        if (handleRecordingStarted) c.off("recording-started", handleRecordingStarted);
        if (handleRecordingStopped) c.off("recording-stopped", handleRecordingStopped);
        onCallObject?.(null);
        void trackDailyDestroy(c.destroy());
        callRef.current = null;
        setCallObject(null);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomUrl, token]);

  const local = participants.find((p) => p.local);
  // Derived from the actual track state on every participant-updated event,
  // not tracked in separate useState — live-stream-room.tsx's own reconnect
  // effect and its "tap to turn on camera" fallback both call
  // dailyCall.setLocalVideo/setLocalAudio directly (bypassing these toggle
  // handlers entirely), so a separately-tracked boolean here would drift
  // out of sync with reality the moment either of those fired. This can't.
  const localAudioOn = Boolean(local && trackIsOn(local.tracks.audio.state));
  const localVideoOn = Boolean(local && trackIsOn(local.tracks.video.state));
  const localScreenSharing = Boolean(local && trackIsOn(local.tracks.screenVideo.state));
  // Desktop browsers only, as in direct-call-frame.tsx: never the native app or a mobile browser (screen-share-support.ts).
  const screenShareSupported = useScreenShareSupport();
  const screenShareFailure = useScreenShareFailure(callObject);

  const toggleAudio = useCallback(() => {
    callRef.current?.setLocalAudio(!localAudioOn);
  }, [localAudioOn]);

  const toggleVideo = useCallback(() => {
    callRef.current?.setLocalVideo(!localVideoOn);
  }, [localVideoOn]);

  const toggleScreenShare = useCallback(() => {
    if (localScreenSharing) {
      callRef.current?.stopScreenShare();
    } else {
      callRef.current?.startScreenShare();
    }
  }, [localScreenSharing]);

  // is_owner is the ONLY reliable "can this participant actually broadcast"
  // signal in this app's rooms — confirmed live (see the debug pill in
  // live-stream-room.tsx): a plain viewer reports permissions.canSend:true
  // too, since createMeetingToken (daily.ts) never sets permissions.canSend
  // on any token, viewer or approved guest — canSend is just Daily's
  // default value, not something this app's tokens ever restrict per
  // participant. The actual restriction is owner_only_broadcast at the
  // room level, which is only lifted by is_owner:true — the same thing
  // daily.ts's createMeetingToken comment already documents, and which
  // joinLiveStream grants to approved GUEST/COHOST members, not just the
  // host. Trusting canSend here (an earlier version of this file did) drew
  // a video tile for every connected viewer, not just actual broadcasters.
  function canBroadcast(p: DailyParticipant) {
    return p.owner;
  }
  const broadcasters = participants
    .filter(canBroadcast)
    .sort((a, b) => Number(b.local) - Number(a.local) || Number(b.owner) - Number(a.owner));
  const localCanBroadcast = Boolean(local && canBroadcast(local));

  // Quality steps down as the stage grows (src/lib/live-stage.ts stageQuality): full up to 4 people on stage besides
  // the host, then each broadcaster publishes fewer simulcast layers (lower top resolution and bitrate) and every
  // client asks for a lower layer of everyone, so 11 tiles stay smooth on a phone and on a weak connection.
  const landscape = useLandscape();
  const quality = stageQuality(Math.max(0, broadcasters.length - 1));
  const grid = stageGrid(broadcasters.length, landscape);
  const joined = Boolean(local);
  useEffect(() => {
    const call = callRef.current;
    if (!call || !joined) return;
    // Both are best effort: a rejected update leaves Daily's own adaptive defaults in place, never breaks the call.
    if (localCanBroadcast) {
      call.updateSendSettings({ video: { maxQuality: quality.sendMaxQuality } }).catch(() => undefined);
    }
    call.updateReceiveSettings({ base: { video: { layer: quality.receiveLayer } } }).catch(() => undefined);
  }, [joined, localCanBroadcast, quality.sendMaxQuality, quality.receiveLayer]);

  return (
    <div className="relative flex h-full w-full flex-col bg-black">
      {broadcasters.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center text-sm text-white/60">
          {joinError ? <span role="alert" className="text-danger">{calls.direct.errors[joinError]}</span> : calls.direct.connecting}
        </div>
      ) : (
        // Every tile fits on one screen (no scrolling away from someone on stage): a fixed columns x rows grid for the
        // tile count and orientation, each cell sharing the height equally.
        <div
          className="grid min-h-0 flex-1 gap-1 p-1"
          data-quality={quality.tier}
          style={{
            gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))`,
          }}
        >
          {broadcasters.map((p) => (
            <ParticipantTile
              key={p.session_id}
              participant={p}
              compact={quality.tier !== "full"}
              // Only this stream's actual host gets the control, and never
              // on your own tile — that's the bottom tray's toggleAudio
              // above, a normal self-mute, not this force-mute-someone-else
              // one. Daily's own updateParticipant is the mechanism (see
              // onToggleMute below) — confirmed against daily-js's own
              // docs before building this: a meeting owner can force-mute
              // (setAudio: false) another participant for everyone, not
              // just hide them locally.
              onToggleMute={isHost && !p.local ? () => callRef.current?.updateParticipant(p.session_id, { setAudio: !trackIsOn(p.tracks.audio.state) }) : undefined}
            />
          ))}
        </div>
      )}

      {localCanBroadcast && (
        // Fills the same footprint Daily's own Prebuilt tray used to —
        // live-stream-room.tsx's chat/reaction overlays already reserve
        // this bottom strip (see their "7rem" bottom offset comments) for
        // exactly this reason, so nothing there needs to change. Falls back
        // to var(--safe-area-inset-bottom) alongside env() — see nav.tsx's
        // comment on why the plain env() alone isn't reliable enough on
        // Android here.
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex justify-center pb-3"
          style={{ paddingBottom: "calc(0.75rem + max(env(safe-area-inset-bottom), var(--safe-area-inset-bottom, 0px)))" }}
        >
          {/* chrome-scale: an icon-only row that can't wrap — see globals.css. */}
          <div className="chrome-scale pointer-events-auto relative flex items-center gap-2 rounded-full hig-material-dark bg-black/60 backdrop-blur-md px-3 py-2">
            {screenShareFailure && (
              <span
                role="alert"
                className="pointer-events-none absolute bottom-full left-1/2 mb-2 w-max max-w-[min(20rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl bg-black/80 px-3 py-1.5 text-center text-xs text-white"
              >
                {controls.screenShareErrors[screenShareFailure]}
              </span>
            )}
            <button
              type="button"
              onClick={toggleAudio}
              title={localAudioOn ? controls.mute : controls.unmute}
              aria-label={localAudioOn ? controls.muteMic : controls.unmuteMic}
              className={`flex h-10 w-10 items-center justify-center rounded-full text-white ${
                localAudioOn ? "bg-white/20" : "bg-danger"
              }`}
            >
              {localAudioOn ? <Mic size={16} /> : <MicOff size={16} />}
            </button>
            <button
              type="button"
              onClick={toggleVideo}
              title={localVideoOn ? controls.cameraOff : controls.cameraOn}
              aria-label={localVideoOn ? controls.cameraOff : controls.cameraOn}
              className={`flex h-10 w-10 items-center justify-center rounded-full text-white ${
                localVideoOn ? "bg-white/20" : "bg-danger"
              }`}
            >
              {localVideoOn ? <Video size={16} /> : <VideoOff size={16} />}
            </button>
            {(screenShareSupported || localScreenSharing) && (
              <button
                type="button"
                onClick={toggleScreenShare}
                title={localScreenSharing ? controls.stopSharing : controls.shareScreen}
                aria-label={localScreenSharing ? controls.stopSharingScreen : controls.shareScreen}
                className={`flex h-10 w-10 items-center justify-center rounded-full text-white ${
                  localScreenSharing ? "bg-accent text-accent-ink" : "bg-white/20"
                }`}
              >
                {localScreenSharing ? <ScreenShareOff size={16} /> : <ScreenShare size={16} />}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Attaches one participant's video (and, for everyone but ourselves, audio)
 * track onto real <video>/<audio> elements. createCallObject() mode has no
 * rendering of its own — this is the manual MediaStreamTrack-attachment
 * Daily's own custom-UI guides describe, the same shape as Prebuilt would
 * do internally, just written out by hand.
 */
function ParticipantTile({
  participant,
  onToggleMute,
  compact = false,
}: {
  participant: DailyParticipant;
  /** A crowded stage (more than 4 besides the host): smaller name label and mute control so the video keeps the room. */
  compact?: boolean;
  /** Present only for the host, on every tile but their own — see the broadcasters.map call site. */
  onToggleMute?: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const videoTrack = participant.tracks.video;
  const audioTrack = participant.tracks.audio;
  const screenTrack = participant.tracks.screenVideo;
  // Screen share takes over this tile's video element when present —
  // simplification deliberate: live streams currently have no product
  // surface that shows more than one video source per participant at once
  // (unlike calls, which never had a screen-share consumer here either).
  const displayTrack = screenTrack.state === "playable" ? screenTrack : videoTrack;

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject =
      displayTrack.state === "playable" && displayTrack.persistentTrack
        ? new MediaStream([displayTrack.persistentTrack])
        : null;
  }, [displayTrack.state, displayTrack.persistentTrack]);

  useEffect(() => {
    if (participant.local) return; // never play our own mic back to ourselves
    const el = audioRef.current;
    if (!el) return;
    el.srcObject =
      audioTrack.state === "playable" && audioTrack.persistentTrack
        ? new MediaStream([audioTrack.persistentTrack])
        : null;
  }, [participant.local, audioTrack.state, audioTrack.persistentTrack]);

  const { t: calls } = useCallsText();
  const hasVideo = displayTrack.state === "playable";
  const name = participant.local ? calls.direct.you : participant.user_name || calls.direct.guest;
  const audioOn = trackIsOn(audioTrack.state);

  return (
    <div className="relative flex min-h-0 min-w-0 items-center justify-center overflow-hidden rounded-lg bg-white/5">
      {/* Mirrored for the local participant only — standard self-view
          convention, same as direct-call-frame.tsx's SelfVideo ("Local
          self-view: camera only, muted..., mirrored like any other
          self-view"). Every other tile (every other broadcaster, from this
          client's point of view) renders unmirrored, true-to-life, exactly
          as before — this is a pure CSS/rendering-only flip with zero effect
          on the actual transmitted video track, so every other viewer (and
          this file's own frame capture in live-stream-room.tsx, which reads
          the raw decoded video/MediaStreamTrack via drawImage, never
          anything CSS-transformed) continues to see the host true-to-life. */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={participant.local}
        className={`h-full w-full object-cover ${participant.local ? "[transform:scaleX(-1)]" : ""} ${hasVideo ? "" : "hidden"}`}
      />
      {!participant.local && <audio ref={audioRef} autoPlay playsInline />}
      {!hasVideo && <span dir="auto" className="text-xs text-white/50">{name}</span>}
      <span
        dir="auto"
        className={`absolute bottom-1.5 left-1.5 max-w-[calc(100%-2.5rem)] truncate rounded hig-material-dark bg-black/50 backdrop-blur-md text-white ${
          compact ? "px-1 py-px text-[0.5625rem]" : "px-1.5 py-0.5 text-[0.625rem]"
        }`}
      >
        {name}
      </span>
      {onToggleMute && (
        // Host-only (see broadcasters.map above) — lets the stream host
        // force-mute/unmute this broadcaster's audio for everyone via
        // Daily's updateParticipant, not just hide it locally.
        <button
          type="button"
          onClick={onToggleMute}
          title={format(audioOn ? calls.controls.muteName : calls.controls.unmuteName, { name })}
          aria-label={format(audioOn ? calls.controls.muteName : calls.controls.unmuteName, { name })}
          className={`absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full text-white hig-material-dark backdrop-blur-md ${
            audioOn ? "bg-black/50" : "bg-danger"
          }`}
        >
          {audioOn ? <Mic size={12} /> : <MicOff size={12} />}
        </button>
      )}
    </div>
  );
}
