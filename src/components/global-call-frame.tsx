"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, PhoneOff, ShieldAlert, Upload, UserPlus, X } from "lucide-react";
import { CallFrame } from "@/components/call-frame";
import { LiveVideoFrame } from "@/components/live-video-frame";
import { DirectCallFrame } from "@/components/direct-call-frame";
import { AddCallParticipantSheet } from "@/components/add-call-participant-sheet";
import { CallBackgroundControl } from "@/components/call-background-control";
import { initialCallBackgroundSettings } from "@/lib/use-call-background";
import { groupCallLabel, useCallRoster } from "@/lib/use-call-roster";
import { useCallSession } from "@/lib/call-session";
import { shareCollabMaterial, collabMaterialFromAppMessage, type SharedMaterial } from "@/lib/collab-material";
import { broadcastCaptureAlert, captureAlertFromAppMessage } from "@/lib/capture-alert";
import { onScreenCaptureDetected, type CaptureKind } from "@/lib/screen-capture-guard";
import { useViewportDrag } from "@/lib/use-viewport-drag";
import { markNativePickerInactive, openFilePicker } from "@/lib/native-picker-activity";
import { useCallsText } from "@/components/calls-text";
import { callLabel } from "@/lib/call-names";
import type { callsEn } from "@/lib/i18n/en/calls";
import { byCode, format } from "@/lib/i18n/locales";
import { callFrameLayer } from "@/lib/overlay-layers";
import { OverlayPortal } from "@/components/overlay-root";

const MATERIAL_ACCEPT = ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,image/jpeg,image/png,image/webp";

type CaptureAlert = { kind: CaptureKind; source: "local" | "remote" };

/** How long a capture alert banner stays up before self-dismissing. */
const CAPTURE_ALERT_DURATION_MS = 6000;

function captureAlertText(alert: CaptureAlert, t: typeof callsEn.frame.capture) {
  if (alert.source === "local") return alert.kind === "recording" ? t.localRecording : t.localScreenshot;
  return alert.kind === "recording" ? t.remoteRecording : t.remoteScreenshot;
}

/**
 * The single place <CallFrame> gets mounted, root-rendered (src/app/layout.tsx)
 * so it survives navigation regardless of which page/component started the
 * session (see call-session.tsx). Toggling `minimized` only changes this
 * wrapper's size/position — the underlying <CallFrame>/Daily iframe never
 * unmounts, so the call itself is never interrupted.
 */
/**
 * `mediaBaseUrl`: the media bucket's public base (R2_PUBLIC_URL), the only place a shared material may come from.
 * `userId`: the signed-in member, whose video background choice (kept per user on this device) a Collab session uses.
 */
export function GlobalCallFrame({ mediaBaseUrl, userId }: { mediaBaseUrl: string | null; userId: string }) {
  const { session, minimized, dailyCall, setDailyCall, finishSession, hangUp, minimize, expand, reconnectingRef } = useCallSession();
  const [sharedMaterial, setSharedMaterial] = useState<SharedMaterial | null>(null);
  const [uploadingMaterial, setUploadingMaterial] = useState(false);
  const { t: calls } = useCallsText();
  const t = calls.frame;
  // The failure's code, worded where it is shown.
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [captureAlert, setCaptureAlert] = useState<CaptureAlert | null>(null);
  const [addingPerson, setAddingPerson] = useState(false);
  const callInfo = session?.renderer === "direct" ? session.call : undefined;
  const { roster, refresh: refreshRoster } = useCallRoster(callInfo);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const captureAlertTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const minimizedDrag = useViewportDrag(widgetRef);

  // A material shared in one session shouldn't bleed into whatever's
  // started next (or reappear if you leave and rejoin the same one). Reset
  // during render (React's supported pattern for this) rather than in an
  // effect, which would cost an extra render pass for the exact same result.
  const prevSessionKeyRef = useRef(session?.key);
  if (prevSessionKeyRef.current !== session?.key) {
    prevSessionKeyRef.current = session?.key;
    setSharedMaterial(null);
    setUploadError(null);
    setCaptureAlert(null);
    setAddingPerson(false);
    minimizedDrag.reset();
  }

  function showCaptureAlert(alert: CaptureAlert) {
    setCaptureAlert(alert);
    if (captureAlertTimeoutRef.current) clearTimeout(captureAlertTimeoutRef.current);
    captureAlertTimeoutRef.current = setTimeout(() => setCaptureAlert(null), CAPTURE_ALERT_DURATION_MS);
  }

  // sendAppMessage only reaches *other* participants (see collab-material.ts),
  // so this is how everyone but the uploader sees a shared file appear —
  // the uploader's own copy is set directly in uploadMaterial below. Same
  // channel also carries the other participant's capture alerts.
  useEffect(() => {
    if (!dailyCall) return;
    const handleAppMessage = (ev: { data: unknown }) => {
      const material = collabMaterialFromAppMessage(ev.data, mediaBaseUrl);
      if (material) setSharedMaterial(material);
      const captureKind = captureAlertFromAppMessage(ev.data);
      if (captureKind) showCaptureAlert({ kind: captureKind, source: "remote" });
    };
    dailyCall.on("app-message", handleAppMessage);
    return () => {
      dailyCall.off("app-message", handleAppMessage);
    };
  }, [dailyCall, mediaBaseUrl]);

  // Native screenshot/screen-recording detection (see
  // src/lib/screen-capture-guard.ts) — watching starts/stops with the call
  // session itself (call-session.tsx), this just reacts to what it reports.
  // Re-subscribes whenever dailyCall changes so the closure below always
  // broadcasts on the current call object (e.g. once it's set right after
  // join, or across a reconnect's leave()+join() pair).
  useEffect(() => {
    if (!session) return;
    return onScreenCaptureDetected((kind) => {
      showCaptureAlert({ kind, source: "local" });
      broadcastCaptureAlert(dailyCall, kind);
    });
  }, [session, dailyCall]);

  async function uploadMaterial(file: File | undefined) {
    if (!file || !session?.collab) return;
    setUploadError(null);
    setUploadingMaterial(true);
    const result = await shareCollabMaterial({ file, conversationId: session.collab.conversationId, dailyCall });
    setUploadingMaterial(false);
    if (!result.ok) {
      setUploadError(result.error);
      return;
    }
    setSharedMaterial(result.material);
  }

  if (!session) return null;

  // Once people have been added, the session's own label (whoever the call
  // started with) is no longer who it's with.
  const label = groupCallLabel(roster, callInfo?.currentUserId, calls.someone) ?? callLabel(session.label, calls);
  const ringingInvitees =
    roster?.group && !roster.over
      ? roster.participants.filter((p) => p.status === "RINGING" && p.userId !== callInfo?.currentUserId)
      : [];
  const inCallIds = new Set(
    roster?.participants.filter((p) => p.status === "RINGING" || p.status === "JOINED").map((p) => p.userId),
  );

  // The call's place in the overlay scale (src/lib/overlay-layers.ts): a 1:1 / group / Collab call is on the call
  // layer, above every picker, sheet and viewer, so a call started from a sheet or list is always the thing on top
  // (the start also closes those, see call-session.tsx). Only a live stream's video stays low, under the live room's
  // own controls. Portaled to the root overlay host, like every overlay.
  const layer = callFrameLayer(session.renderer);

  return (
    <OverlayPortal z={layer.controls}>
      <div
        ref={widgetRef}
        className={
          minimized
            ? // chrome-scale: this floating widget is video, not text — sized in
              // rem it would be wider than the screen at a large iOS text size
              // (see globals.css).
              `chrome-scale fixed h-40 w-64 overflow-hidden rounded-xl border border-line bg-black shadow-lg${minimizedDrag.position ? "" : " right-4"}`
            : "fixed inset-0 bg-black"
        }
        // bottom offset as an inline style, not a `bottom-*` Tailwind
        // utility — that wasn't taking effect here for reasons that didn't
        // reproduce for any other utility on this same element (right-4/
        // h-40/w-64 all applied correctly); this is a guaranteed-to-
        // work fallback. 5rem clears the mobile bottom nav (layout.tsx's
        // `pb-16` on signed-in users) — a bit more clearance than strictly
        // needed on desktop, not worth a resize-aware breakpoint for.
        //
        // Once dragged, minimizedDrag.position's explicit left/top takes
        // over from the right-4/bottom:5rem default corner entirely —
        // mixing a dragged `left` with the still-applied `right-4` class
        // works out fine in practice (the explicit `width` above wins per
        // CSS's over-constrained rules), but the corner class is also
        // dropped above just to keep the two positioning modes unambiguous.
        style={
          minimized
            ? minimizedDrag.position
              ? { zIndex: layer.frame, left: minimizedDrag.position.left, top: minimizedDrag.position.top }
              : { zIndex: layer.frame, bottom: "5rem" }
            : { zIndex: layer.frame }
        }
      >
        {session.renderer === "custom" ? (
          <LiveVideoFrame
            roomUrl={session.roomUrl}
            token={session.token}
            isHost={session.isHost}
            onCallObject={setDailyCall}
            onLeave={() => {
              // Same reconnect-vs-real-hangup distinction as CallFrame below.
              if (reconnectingRef.current) return;
              finishSession(session.key);
            }}
          />
        ) : session.renderer === "direct" ? (
          <DirectCallFrame
            roomUrl={session.roomUrl}
            token={session.token}
            type={session.type}
            peerName={session.label}
            prewarmKey={session.key}
            roster={roster}
            selfUserId={callInfo?.currentUserId}
            callId={callInfo?.callId}
            role={callInfo?.role}
            onCallObject={setDailyCall}
            isCallOver={session.isOver}
            onLeave={() => {
              // Not wired to Daily's "left-meeting" the way the other two
              // renderers are: DirectCallFrame reconnects from an
              // involuntary drop by itself and only calls this once the
              // call is really over (retries exhausted, the room gone, or
              // the peer never came back) — see call-resilience.ts. The
              // user's own hang-up doesn't come through here at all (see
              // hangUp on CallSessionContext).
              finishSession(session.key);
            }}
          />
        ) : (
          <CallFrame
            roomUrl={session.roomUrl}
            token={session.token}
            type={session.type}
            activeSpeakerMode={session.activeSpeakerMode}
            // Collab sessions only (call-background.ts): Prebuilt runs Daily's video processor in its own iframe.
            initialInputSettings={
              session.collab ? (browser) => initialCallBackgroundSettings(userId, browser, "prebuilt") : undefined
            }
            onCallObject={setDailyCall}
            onLeave={() => {
              // A leave() that's the first half of an internal reconnect (see
              // reconnectingRef on CallSessionContext / live-stream-room.tsx's
              // canSend-token-refresh flow) still fires "left-meeting" same as
              // a real hangup — this is what tells the two apart.
              if (reconnectingRef.current) return;
              finishSession(session.key);
            }}
          />
        )}

        {minimized && (
          // Transparent drag handle over the whole widget, above the Daily
          // iframe (z-0) but below the Expand/Hang-up buttons (z-10) so
          // those stay clickable — needed because the iframe is
          // cross-origin and would otherwise swallow the pointer events
          // this drag depends on before they ever reached this component.
          <div
            {...minimizedDrag.handlers}
            className="absolute inset-0 z-[5] cursor-grab touch-none select-none active:cursor-grabbing"
          />
        )}

        {minimized && (
          // Positioned relative to the small widget itself — a self-
          // contained corner of its own, nothing else renders there, so no
          // stacking-context concerns like the fullscreen button below.
          <div className="absolute right-2 top-2 z-10 flex items-center gap-2">
            <span dir="auto" className="hig-material-dark max-w-[7rem] truncate rounded-md bg-black/60 backdrop-blur-md px-2 py-1 text-xs text-white">
              {label}
            </span>
            <button
              type="button"
              onClick={expand}
              title={t.expand}
              aria-label={t.expand}
              className="hig-material-dark rounded-md bg-black/60 backdrop-blur-md p-2.5 text-white transition-transform hover:bg-black/80 active:scale-90"
            >
              <Maximize2 size={14} />
            </button>
            <button
              type="button"
              // Daily's own leave button becomes impractically small at this
              // size — hangUp() calls .leave() directly and lets the
              // resulting "left-meeting" event drive CallFrame's onLeave
              // above, same cleanup path as a normal in-app hangup (a 1:1
              // call is ended directly instead — see hangUp on
              // CallSessionContext). Extra ms-1 keeps this
              // separated from Expand — the highest-consequence control in
              // the widget shouldn't sit flush against a low-stakes one.
              onClick={hangUp}
              title={t.hangUp}
              aria-label={t.hangUp}
              className="ms-1 rounded-md bg-danger p-2.5 text-white transition-transform hover:opacity-90 active:scale-90"
            >
              <PhoneOff size={14} />
            </button>
          </div>
        )}

        {!minimized && ringingInvitees.length > 0 && (
          // Top centre: the self-view tile starts in the top-left corner and
          // the control tray and Leave/Minimize bar hold the bottom.
          <div className="pointer-events-none absolute inset-x-0 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-10 flex flex-wrap justify-center gap-1 px-32" role="status">
            {ringingInvitees.map((p) => (
              <span
                key={p.userId}
                className="hig-material-dark max-w-full truncate rounded-full bg-black/60 px-3 py-1.5 text-xs text-white backdrop-blur-md"
              >
                {p.name ? format(t.callingInvitee, { name: p.name }) : t.callingSomeone}
              </span>
            ))}
          </div>
        )}

        {!minimized && captureAlert && (
          // Sits above the sharedMaterial panel below (z-20 > z-[15], both inside this wrapper's own stacking context) so a
          // capture alert is never hidden behind an open material preview —
          // this is a security-relevant notice, it should always win.
          <div className="pointer-events-none fixed inset-x-4 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-20 flex justify-center">
            <div
              role="alert"
              className="pointer-events-auto flex items-center gap-2 rounded-lg border border-danger/40 bg-danger px-3 py-2 text-sm font-medium text-white shadow-lg"
            >
              <ShieldAlert size={16} className="shrink-0" />
              <span>{captureAlertText(captureAlert, t.capture)}</span>
              <button
                type="button"
                onClick={() => setCaptureAlert(null)}
                title={t.dismiss}
                aria-label={t.dismiss}
                className="shrink-0 rounded-md p-2 -m-1 transition-transform hover:bg-white/20 active:scale-90"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {!minimized && sharedMaterial && (
          // A floating panel over the call, not inside Daily's own iframe —
          // that's cross-origin, so this is the only place content Daily
          // didn't render itself can actually appear "in" the session. Sits
          // above the video (inside the wrapper's own stacking context) but
          // below the Leave/Minimize/Upload controls (the controls layer,
          // a sibling of the wrapper) so those stay reachable.
          <div className="pointer-events-none fixed inset-x-4 top-[calc(1rem+max(env(safe-area-inset-top),var(--status-bar-inset-top,0px)))] z-[15] flex justify-center">
            <div className="pointer-events-auto flex max-h-[70vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
              <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                <span dir="auto" className="min-w-0 truncate text-xs font-medium">{sharedMaterial.name}</span>
                <button
                  type="button"
                  onClick={() => setSharedMaterial(null)}
                  title={t.close}
                  aria-label={t.close}
                  className="shrink-0 rounded-md p-2 -m-1 text-foreground-soft transition-transform hover:bg-background active:scale-90"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto bg-background">
                {sharedMaterial.contentType.startsWith("image/") ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={sharedMaterial.url} alt={sharedMaterial.name} className="mx-auto max-h-[65vh] object-contain" />
                ) : sharedMaterial.contentType === "application/pdf" ? (
                  <iframe src={sharedMaterial.url} title={sharedMaterial.name} className="h-[65vh] w-full" />
                ) : (
                  <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-foreground-soft">
                    <span>{t.noPreview}</span>
                    <a
                      href={sharedMaterial.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium hover:border-accent hover:text-accent"
                    >
                      {format(t.open, { name: sharedMaterial.name })}
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {!minimized && (
        // Rendered as a SIBLING of the video wrapper above, not a
        // descendant — `position: fixed` + `z-index` establishes a new
        // stacking context, so a high z-index on a *descendant* can never
        // out-rank a sibling of its ancestor (e.g. LiveStreamRoom's
        // top-corner Record/Screenshot/viewer-count bars, viewer layer) no matter
        // how large that descendant's own z-index is. This has to sit at
        // the same level as that div to actually win. Bottom-right since
        // every corner near the top is already spoken for between those
        // and Daily's own built-in controls.
        //
        // bottom is an inline style, not the `bottom-4` Tailwind utility it
        // used to be — plain `bottom-4` put this bar (including the only
        // hang-up button CallFrame/LiveVideoFrame's Prebuilt/custom UIs
        // don't already provide their own reachable one for) right under a
        // phone's on-screen gesture bar/nav buttons once edge-to-edge was
        // enabled (see MainActivity's EdgeToEdge.enable()), confirmed live:
        // partly or fully covered by the system nav footer. Falls back to
        // var(--safe-area-inset-bottom) too — see nav.tsx's comment on that
        // one; plain env() alone isn't reliable enough on Android here
        // either. Both are 0 anywhere that isn't edge-to-edge, so this is a
        // no-op elsewhere — same pattern nav.tsx's bottom tab bar and
        // live-video-frame.tsx's control tray already use.
        <div
          className="fixed right-4 flex items-center gap-2"
          style={{ zIndex: layer.controls, bottom: "calc(1rem + max(env(safe-area-inset-bottom), var(--safe-area-inset-bottom, 0px)))" }}
        >
          {uploadError && (
            <span className="max-w-[10rem] truncate rounded-md bg-danger/90 px-2 py-1 text-xs text-white">
              {byCode(t.uploadErrors, uploadError)}
            </span>
          )}
          {session.collab && (session.renderer ?? "prebuilt") === "prebuilt" && (
            // Video background (call-background-control.tsx): shown only where Daily can apply one.
            <CallBackgroundControl call={dailyCall} userId={userId} renderer="prebuilt" tone="call" />
          )}
          {session.collab && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={MATERIAL_ACCEPT}
                className="hidden"
                onChange={(e) => {
                  markNativePickerInactive();
                  uploadMaterial(e.target.files?.[0]);
                  // Cleared so picking the same file again still fires `change`.
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={uploadingMaterial}
                // The pre-join card's own "Upload material" button (see
                // collab-session-room.tsx) sits behind this fullscreen
                // wrapper once a session is joined — this is the only
                // reachable trigger for it once you're actually in the call.
                onClick={() => {
                  openFilePicker(fileInputRef.current);
                }}
                title={t.uploadMaterial}
                aria-label={t.uploadMaterial}
                className="hig-material-dark rounded-md bg-black/60 backdrop-blur-md p-2.5 text-white transition-transform hover:bg-black/80 active:scale-90 disabled:opacity-50"
              >
                <Upload size={14} />
              </button>
            </>
          )}
          {callInfo && (
            <button
              type="button"
              // Needs the roster to know who is already in the call, and
              // there is nobody to add to a call this side is leaving.
              disabled={!roster || roster.over}
              onClick={() => setAddingPerson(true)}
              title={t.addSomeone}
              aria-label={t.addSomeone}
              className="hig-material-dark rounded-md bg-black/60 backdrop-blur-md p-2.5 text-white transition-transform hover:bg-black/80 active:scale-90 disabled:opacity-50"
            >
              <UserPlus size={14} />
            </button>
          )}
          <button
            type="button"
            // App-level leave control alongside Minimize, not just Daily's
            // own in-iframe leave button — same hangUp() call as the
            // minimized widget's hang-up button above, kept reachable even
            // fullscreen so leaving never depends on finding Daily's own
            // control inside the call UI (e.g. tucked under its "..." menu
            // on a narrow viewport). Extra ms-1 keeps it separated from
            // Upload — the highest-consequence control here shouldn't sit
            // flush against a low-stakes one.
            onClick={hangUp}
            title={t.leave}
            aria-label={t.leave}
            className="ms-1 rounded-md bg-danger p-2.5 text-white transition-transform hover:opacity-90 active:scale-90"
          >
            <PhoneOff size={14} />
          </button>
          <button
            type="button"
            onClick={minimize}
            title={t.minimize}
            aria-label={t.minimize}
            className="hig-material-dark ms-1 rounded-md bg-black/60 backdrop-blur-md p-2.5 text-white transition-transform hover:bg-black/80 active:scale-90"
          >
            <Minimize2 size={14} />
          </button>
        </div>
      )}

      {callInfo && (
        <AddCallParticipantSheet
          open={addingPerson && !minimized}
          onClose={() => setAddingPerson(false)}
          callId={callInfo.callId}
          excludeIds={inCallIds}
          onInvited={refreshRoster}
        />
      )}
    </OverlayPortal>
  );
}
