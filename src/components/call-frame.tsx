"use client";

import { useEffect, useRef, useState } from "react";
import type {
  DailyBrowserInfo,
  DailyCall,
  DailyCustomTrayButtons,
  DailyInputSettings,
  DailyLanguage,
  DailyEventObjectAvailableDevicesUpdated,
  DailyEventObjectCustomButtonClick,
  DailyMediaDeviceInfo,
} from "@daily-co/daily-js";
import { Capacitor } from "@capacitor/core";
import { useCallsText } from "@/components/calls-text";
import { trackDailyDestroy } from "@/lib/call-prewarm";
import { canShareScreen } from "@/lib/screen-share-support";
import { isWebRtcUnavailable } from "@/lib/webrtc-support";
import { reportWebRtcUnavailable } from "@/lib/webrtc-support-report";
import { callsEn } from "@/lib/i18n/en/calls";
import type { Locale } from "@/lib/i18n/locales";

const SCREEN_SHARE_BUTTON_ID = "screenshare";
const AUDIO_OUTPUT_BUTTON_ID = "audiooutput";
const CAMERA_SWITCH_BUTTON_ID = "cameraswitch";

// Inline data URI, not a hosted asset — daily-js's customTrayButtons API
// wants a real iconPath URL, and this is a static monitor glyph with no
// reason to round-trip through R2/next/image for it. Plain white; Daily
// gives the button its own dark tray background regardless of app theme.
const SCREEN_SHARE_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  );
const SPEAKER_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 9 8 9 13 4 13 20 8 15 3 15 3 9"/><path d="M17 7a6 6 0 0 1 0 10"/><path d="M20 4a10 10 0 0 1 0 16"/></svg>',
  );
const CAMERA_SWITCH_ICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7h-3.17L15 5h-6l-1.83 2H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Z"/><path d="M15 13a3 3 0 1 1-6 0"/><path d="M17 4v3M19 6l-2-2"/></svg>',
  );

/** Loud-speaker-ish label — the deviceId "default" is common across
 *  platforms, but the actual output name is the only reliable signal for
 *  which entry is the phone's own loudspeaker (vs. earpiece/Bluetooth/wired
 *  headset), since deviceIds and ordering otherwise vary by browser. */
function isSpeakerDevice(device: MediaDeviceInfo) {
  return /speaker/i.test(device.label);
}

/**
 * Embeds Daily's own prebuilt call UI (mute/camera/hang-up controls already
 * built in) rather than hand-rolling a WebRTC UI — this is the whole reason
 * calling shipped as a Daily.co integration instead of raw WebRTC. Every
 * room this app creates already has enable_screenshare on (see daily.ts),
 * but Daily's prebuilt UI doesn't surface a screen-share control of its own
 * — customTrayButtons adds one to the same tray Daily renders (including
 * folding it into its own "…" More overflow on a narrow/mobile viewport,
 * same as Daily's built-in buttons), rather than building a separate,
 * disconnected control outside the call UI.
 */
// The call provider's own interface (its tray, menus and prompts, inside its iframe) comes in these languages of
// ours (DailyLanguage in the installed daily-js); it has no Arabic, Hindi or Swahili. Where it has none, it stays
// English, and so do the buttons this file adds to its tray.
const PROVIDER_LANGUAGE: Record<Locale, DailyLanguage | null> = {
  en: "en",
  es: "es",
  fr: "fr",
  pt: "pt-BR",
  ar: null,
  de: "de",
  it: "it",
  hi: null,
  sw: null,
};

export function CallFrame({
  roomUrl,
  token,
  type,
  onLeave,
  onCallObject,
  onRecordingChange,
  activeSpeakerMode,
  initialInputSettings,
}: {
  roomUrl: string;
  token: string;
  type: "AUDIO" | "VIDEO";
  onLeave: () => void;
  /** Hands the parent the live DailyCall instance (and null on teardown) so it can drive things daily-js supports but the prebuilt UI doesn't expose a button for, e.g. call.startRecording()/stopRecording(). */
  onCallObject?: (call: DailyCall | null) => void;
  onRecordingChange?: (recording: boolean) => void;
  /** Daily defaults to fullscreening whoever's talking; pass false to default to a tiled grid (split screen) instead — used for Go Live so the host and any co-hosts/guests show side by side. */
  activeSpeakerMode?: boolean;
  /**
   * Read once, right before join(): this person's own input settings for the session (a Collab session's video
   * background, see use-call-background.ts), so the first frame sent already has it. Given Daily's browser report.
   */
  initialInputSettings?: (browser: DailyBrowserInfo | null) => DailyInputSettings | undefined;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const callRef = useRef<DailyCall | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const { locale, t: calls } = useCallsText();
  const providerLanguage = PROVIDER_LANGUAGE[locale];
  // Read through a ref: the effect below runs once per room and must not re-run (and rejoin) when wording changes.
  const textRef = useRef({ language: providerLanguage, calls: providerLanguage ? calls : callsEn });
  const initialInputSettingsRef = useRef(initialInputSettings);
  useEffect(() => {
    textRef.current = { language: providerLanguage, calls: providerLanguage ? calls : callsEn };
    initialInputSettingsRef.current = initialInputSettings;
  });

  useEffect(() => {
    let cancelled = false;
    let handleRecordingStarted: (() => void) | null = null;
    let handleRecordingStopped: (() => void) | null = null;
    let handleCustomButtonClick: ((ev: DailyEventObjectCustomButtonClick) => void) | null = null;
    let syncScreenShareButton: (() => void) | null = null;
    let handleAvailableDevicesUpdated: ((ev: DailyEventObjectAvailableDevicesUpdated) => void) | null = null;
    let handleJoinedMeeting: (() => void) | null = null;
    let handleParticipantUpdated: (() => void) | null = null;

    // Dynamic import, not a static one: this package touches browser globals
    // at module load, so it must never be evaluated during SSR of this
    // "use client" component's initial server-rendered pass.
    import("@daily-co/daily-js").then(({ default: DailyIframe }) => {
      if (cancelled || !containerRef.current) return;

      // Mutated in place and always pushed as a whole via
      // updateCustomTrayButtons — Daily removes any button whose key is
      // missing from a given update call, so the screen-share and audio
      // -output buttons must always be sent together or one wipes the other.
      // Screen share only where it can work: never the native app's WebView or a mobile browser, which have no
      // getDisplayMedia(), so the button used to be a dead click there (see screen-share-support.ts).
      let dailySupportsScreenShare: boolean | null = null;
      try {
        dailySupportsScreenShare = DailyIframe.supportedBrowser().supportsScreenShare;
      } catch {
        dailySupportsScreenShare = null;
      }
      const screenShareSupported = canShareScreen({
        isNativeApp: Capacitor.isNativePlatform(),
        hasGetDisplayMedia: typeof navigator.mediaDevices?.getDisplayMedia === "function",
        dailySupportsScreenShare,
      });
      const trayButtons: DailyCustomTrayButtons = screenShareSupported
        ? {
            [SCREEN_SHARE_BUTTON_ID]: {
              iconPath: SCREEN_SHARE_ICON,
              label: textRef.current.calls.tray.shareScreen,
              tooltip: textRef.current.calls.tray.shareScreenTip,
            },
          }
        : {};

      // daily-js refuses to create the frame at all on a web view without WebRTC ("WebRTC not supported or
      // suppressed": Lockdown Mode, src/lib/webrtc-support.ts). Say so instead of an empty screen; Leave still ends
      // the session (hangUp in call-session.tsx finishes it when there is no call object).
      let call: DailyCall;
      try {
        call = DailyIframe.createFrame(containerRef.current, {
          showLeaveButton: true,
          showFullscreenButton: true,
          // A draggable stand-in for this tile (reading the local track from
          // the parent page and rendering it in an external overlay) was
          // tried and reverted — confirmed live that Prebuilt's local track
          // metadata looks valid from the parent page (truthy
          // persistentTrack) but isn't an actually-playable MediaStreamTrack
          // outside the iframe's own cross-origin context: the video element
          // just showed the browser's native "no playable source" icon.
          // Daily's own built-in self-view (fixed in place, not draggable)
          // stays on instead.
          iframeStyle: { width: "100%", height: "100%", border: "0" },
          // English is the provider's default and is left unset, exactly as before.
          ...(textRef.current.language && textRef.current.language !== "en" ? { lang: textRef.current.language } : {}),
          ...(activeSpeakerMode === undefined ? {} : { activeSpeakerMode }),
          customTrayButtons: trayButtons,
        });
      } catch (err) {
        if (!isWebRtcUnavailable(err)) throw err;
        reportWebRtcUnavailable("prebuilt");
        setUnsupported(true);
        return;
      }
      callRef.current = call;

      call.on("left-meeting", onLeave);
      handleRecordingStarted = () => onRecordingChange?.(true);
      handleRecordingStopped = () => onRecordingChange?.(false);
      call.on("recording-started", handleRecordingStarted);
      call.on("recording-stopped", handleRecordingStopped);

      // Reflects whether *this* participant is currently sharing back onto
      // the button itself (active highlight + label), since Daily's own
      // customTrayButtons has no built-in toggle/pressed concept.
      syncScreenShareButton = () => {
        const sharing = Boolean(call.participants().local?.screen);
        if (!screenShareSupported && !sharing) {
          if (!(SCREEN_SHARE_BUTTON_ID in trayButtons)) return;
          delete trayButtons[SCREEN_SHARE_BUTTON_ID];
          call.updateCustomTrayButtons({ ...trayButtons });
          return;
        }
        const tray = textRef.current.calls.tray;
        trayButtons[SCREEN_SHARE_BUTTON_ID] = {
          iconPath: SCREEN_SHARE_ICON,
          label: sharing ? tray.stopSharing : tray.shareScreen,
          tooltip: sharing ? tray.stopSharingTip : tray.shareScreenTip,
          visualState: sharing ? "active" : "default",
        };
        call.updateCustomTrayButtons({ ...trayButtons });
      };

      // Audio output (speaker) selection. Only added to the tray once more
      // than one output device is known — most desktop browsers report
      // exactly one until a headset is plugged in, and a single-option
      // "switch" button would just be a dead click. Phones typically report
      // at least the earpiece/receiver plus "Speakerphone", so this is where
      // the button actually shows up in practice.
      let outputDevices: DailyMediaDeviceInfo[] = [];
      let outputIndex = 0;
      // updateCustomTrayButtons() throws ("only supported after join") if
      // called before the call has actually joined the meeting — and
      // enumerateDevices()/"available-devices-updated" can both resolve
      // while join() is still in flight, race-losing against it. That throw
      // was surfacing from inside a device-update callback running during
      // the join handshake, aborting the connection outright (rings fine,
      // then silently fails to connect on accept). Deferring the tray
      // update until "joined-meeting" — and re-applying it once devices are
      // already known by the time that fires — fixes this without losing
      // the feature.
      let joined = false;
      const syncOutputButton = () => {
        if (!joined) return;
        if (outputDevices.length > 1) {
          const current = outputDevices[outputIndex];
          const onSpeaker = Boolean(current && isSpeakerDevice(current));
          trayButtons[AUDIO_OUTPUT_BUTTON_ID] = {
            iconPath: SPEAKER_ICON,
            label: onSpeaker
              ? textRef.current.calls.tray.speaker
              : (current?.label || textRef.current.calls.tray.audioOutput).slice(0, 24),
            tooltip: textRef.current.calls.controls.switchOutputHint,
            visualState: onSpeaker ? "active" : "default",
          };
        } else {
          delete trayButtons[AUDIO_OUTPUT_BUTTON_ID];
        }
        call.updateCustomTrayButtons({ ...trayButtons });
      };
      // Front/back camera switch. Video calls only — an audio call's camera
      // stays off unless the user turns it on via Daily's own built-in
      // toggle, and it's not worth the extra event plumbing to show/hide
      // this button mid-call in response to that. isNativeApp is the signal
      // that actually decides it: this app's real mobile audience is the
      // Capacitor wrapper (capacitor.config.ts), where every device has a
      // front and back camera, so there's no "dead click" risk to gate
      // against. cameraCount/canFlipFacingMode are best-effort fallbacks
      // for a browser tab, where hardware isn't a given — but confirmed
      // live on a Samsung phone that BOTH are unreliable there: some
      // Android camera HALs collapse front+back into a single
      // enumerateDevices() videoinput entry, AND Android Chrome's
      // getCapabilities().facingMode reporting is itself incomplete (a
      // known Chromium/Android gap) — cycleCamera() worked fine on that
      // hardware regardless, both signals just under-reported it.
      let cameraCount = 0;
      let canFlipFacingMode = false;
      const isNativeApp = typeof window !== "undefined" && Capacitor.isNativePlatform();
      const syncCameraSwitchButton = () => {
        if (!joined) return;
        if (type === "VIDEO" && (isNativeApp || cameraCount > 1 || canFlipFacingMode)) {
          trayButtons[CAMERA_SWITCH_BUTTON_ID] = {
            iconPath: CAMERA_SWITCH_ICON,
            label: textRef.current.calls.tray.flipCamera,
            tooltip: textRef.current.calls.controls.switchCameraHint,
          };
        } else {
          delete trayButtons[CAMERA_SWITCH_BUTTON_ID];
        }
        call.updateCustomTrayButtons({ ...trayButtons });
      };
      const refreshFacingModeSupport = () => {
        const track = call.participants().local?.tracks?.video?.persistentTrack;
        if (!track || typeof track.getCapabilities !== "function") {
          canFlipFacingMode = false;
          return;
        }
        try {
          const facingModes = track.getCapabilities().facingMode;
          canFlipFacingMode = Array.isArray(facingModes) && facingModes.length > 1;
        } catch {
          canFlipFacingMode = false;
        }
      };
      const applyDevices = (devices: DailyMediaDeviceInfo[]) => {
        outputDevices = devices.filter((d) => d.kind === "audiooutput");
        if (outputIndex >= outputDevices.length) outputIndex = 0;
        cameraCount = devices.filter((d) => d.kind === "videoinput").length;
        syncOutputButton();
        syncCameraSwitchButton();
      };
      handleAvailableDevicesUpdated = (ev) => applyDevices(ev.availableDevices as DailyMediaDeviceInfo[]);
      call.on("available-devices-updated", handleAvailableDevicesUpdated);
      handleParticipantUpdated = () => {
        refreshFacingModeSupport();
        syncCameraSwitchButton();
      };
      call.on("participant-updated", handleParticipantUpdated);
      handleJoinedMeeting = () => {
        joined = true;
        refreshFacingModeSupport();
        syncOutputButton();
        syncCameraSwitchButton();
      };
      call.on("joined-meeting", handleJoinedMeeting);
      // The event above only fires on a subsequent change — this covers the
      // devices already available the moment the call starts. Safe to call
      // before join (enumerateDevices() itself has no post-join guard) —
      // only applying its result to the tray does, which the syncs above
      // now account for.
      call.enumerateDevices().then(({ devices }) => applyDevices(devices));

      handleCustomButtonClick = (ev) => {
        if (ev.button_id === SCREEN_SHARE_BUTTON_ID) {
          if (call.participants().local?.screen) {
            call.stopScreenShare();
          } else if (screenShareSupported) {
            call.startScreenShare();
          }
          return;
        }
        if (ev.button_id === AUDIO_OUTPUT_BUTTON_ID) {
          if (outputDevices.length === 0) return;
          outputIndex = (outputIndex + 1) % outputDevices.length;
          call.setOutputDeviceAsync({ outputDeviceId: outputDevices[outputIndex].deviceId }).then(syncOutputButton);
          return;
        }
        if (ev.button_id === CAMERA_SWITCH_BUTTON_ID) {
          call.cycleCamera({ preferDifferentFacingMode: true });
        }
      };
      call.on("custom-button-click", handleCustomButtonClick);
      call.on("local-screen-share-started", syncScreenShareButton);
      call.on("local-screen-share-stopped", syncScreenShareButton);

      // Never allowed to stop the join: anything wrong here just means joining without it.
      let inputSettings: DailyInputSettings | undefined;
      try {
        let browser: DailyBrowserInfo | null = null;
        try {
          browser = DailyIframe.supportedBrowser();
        } catch {
          browser = null;
        }
        inputSettings = initialInputSettingsRef.current?.(browser);
      } catch {
        inputSettings = undefined;
      }

      call.join({
        url: roomUrl,
        token,
        startVideoOff: type === "AUDIO",
        // Current Daily docs specify this as a join()-time property (older
        // versions only documented it at createFrame() — kept above too,
        // since it doesn't hurt) — passing it only at createFrame() is
        // suspected of being why "Go Live"'s grid layout never actually
        // took effect even for the host alone, confirmed live.
        ...(activeSpeakerMode === undefined ? {} : { activeSpeakerMode }),
        ...(inputSettings ? { inputSettings } : {}),
      });
      onCallObject?.(call);
    });

    return () => {
      cancelled = true;
      const call = callRef.current;
      if (call) {
        call.off("left-meeting", onLeave);
        if (handleRecordingStarted) call.off("recording-started", handleRecordingStarted);
        if (handleRecordingStopped) call.off("recording-stopped", handleRecordingStopped);
        if (handleCustomButtonClick) call.off("custom-button-click", handleCustomButtonClick);
        if (syncScreenShareButton) {
          call.off("local-screen-share-started", syncScreenShareButton);
          call.off("local-screen-share-stopped", syncScreenShareButton);
        }
        if (handleAvailableDevicesUpdated) call.off("available-devices-updated", handleAvailableDevicesUpdated);
        if (handleParticipantUpdated) call.off("participant-updated", handleParticipantUpdated);
        if (handleJoinedMeeting) call.off("joined-meeting", handleJoinedMeeting);
        onCallObject?.(null);
        void trackDailyDestroy(call.destroy());
        callRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomUrl, token]);

  // Positioning is the caller's job — src/components/global-call-frame.tsx
  // is the only place this is rendered, and it decides fullscreen vs
  // minimized sizing.
  return (
    <div ref={containerRef} className="relative h-full w-full">
      {unsupported && (
        <div className="absolute inset-0 flex items-center justify-center bg-black px-4 text-center text-sm">
          <span role="alert" className="text-danger">{calls.direct.errors.unsupported}</span>
        </div>
      )}
    </div>
  );
}
