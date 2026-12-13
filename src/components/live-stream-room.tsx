"use client";

import { OverlayLayerProvider } from "@/components/overlay-root";
import { OVERLAY_LAYERS } from "@/lib/overlay-layers";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, Circle as RecordIcon, Download, Eye, Home, Send, Smile, UserPlus, Users, X } from "lucide-react";
import { useCallSession } from "@/lib/call-session";
import { sessionSwitch } from "@/lib/session-switch-instance";
import { leaveLiveRoom } from "@/lib/live-leave-navigation";
import { useGuestPreview } from "@/components/guest-preview";
import {
  joinLiveStream,
  leaveLiveStream,
  endLiveStream,
  getLiveStreamViewerCount,
  getLiveStreamStageRequests,
  respondToStageRequest,
  cancelStageRequest,
  getMyLiveStreamStatus,
  listLiveStreamRecordings,
  getLiveStreamRecordingLink,
  recordLiveStreamHeartbeat,
  requestLiveStreamRecordingPost,
  sendLiveStreamComment,
  getLiveStreamComments,
} from "@/app/actions/live-streams";
import { looksLikeStaleServerActionError } from "@/lib/stale-build";
import { noteStaleActionError } from "@/lib/stale-build-client";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { createCoalescer, createTrailingThrottle, liveStreamSignalKind } from "@/lib/live-stream-signal";
import { EmojiPickerButton } from "@/components/emoji-picker-button";
import { useLiveText } from "@/components/live-text";
import { LiveGiftLayer } from "@/components/live-gift-layer";
import { SendGiftButton } from "@/components/profile-gifts";
import { LiveChallengePanel } from "@/components/live-challenge-panel";
import { formatDuration } from "@/lib/format-date";
import { byCode, format, intlLocale, plural, type Locale } from "@/lib/i18n/locales";
import {
  cancelLiveInvite,
  getLiveStreamInvites,
  getMyLiveInvite,
  inviteToLiveStream,
  respondToLiveInvite,
  type LiveInviteCandidate,
} from "@/app/actions/live-stream-invites";
import { LiveInvitePicker } from "@/components/live-invite-picker";
import { Sheet } from "@/components/sheet";
import { UserAvatar } from "@/components/user-link";
import { LIVE_INVITE_MAX_PER_REQUEST, MAX_LIVE_STAGE, type LiveInviteGone } from "@/lib/live-stage";

// Not migrated to realtime — this is a periodic "I'm still here" keepalive
// the end-inactive-streams cron watches for, not a "refetch when something
// changed" concern, so a timer is the actually-correct mechanism regardless
// of everything else in this file moving to realtime events.
// Once a minute: the cron only ends a stream after 30 silent minutes, so a
// beat every 5s (as this was) bought nothing but 12x the function calls and
// database writes per host and co-host, multiplied by everyone live at once,
// and a Server Action queued ahead of the host's own actions every 5s.
const HEARTBEAT_INTERVAL_MS = 60_000;
// Most often a client re-reads the viewer/stage counts for join/leave churn.
const PRESENCE_REFETCH_INTERVAL_MS = 5000;
// Nothing server-side publishes when a recording finishes — it's started and
// stopped straight against Daily from the browser, and Daily processes it
// for a while after the stop before listing it as finished. The recordings
// list used to catch up only as a side effect of whatever unrelated signal
// came next (a Daily REST call per viewer per comment). Instead, Daily's own
// "recording-stopped" event schedules these few re-checks, each with up to
// RECORDINGS_REFETCH_JITTER_MS added so a whole room doesn't hit Daily's API
// in the same instant.
const RECORDINGS_REFETCH_DELAYS_MS = [5000, 20000, 60000];
const RECORDINGS_REFETCH_JITTER_MS = 5000;
// Same set as StoryViewer's QUICK_REACTIONS (src/components/story-viewer.tsx) for consistency.
const QUICK_REACTIONS = ["❤️", "😂", "😮", "👏", "🔥", "😢"];

type ActiveRoom = { roomUrl: string; token: string };
type StageRole = "GUEST" | "COHOST";
type Role = "VIEWER" | StageRole;
type Recording = { id: string; startedAt: number; durationSeconds: number | null };
type StageRequest = {
  id: string;
  role: StageRole;
  user: { id: string; name: string | null; avatarUrl: string | null };
};
type OpenInvite = { user: { id: string; name: string | null; avatarUrl: string | null } };
type MyInvite = { inviter: { id: string; name: string | null; avatarUrl: string | null }; expiresAt: string };
type StreamComment = {
  id: string;
  content: string;
  createdAt: Date;
  author: { id: string; name: string | null; avatarUrl: string | null };
};

function formatRecordingLabel(recording: Recording, locale: Locale) {
  const date = new Date(recording.startedAt * 1000).toLocaleString(intlLocale(locale) ?? [], {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const minutes = recording.durationSeconds ? Math.round(recording.durationSeconds / 60) : null;
  return minutes ? `${date} · ${formatDuration(minutes, "minute", locale)}` : date;
}

// Which notice the "Record & Post" button leaves behind: worded where it is shown, not where it is set (a Daily
// event handler).
type AutoPostNotice = { ok: boolean; code: "failed" | "set" | "recordFailed" };
// cameraStartError's value for the app's own "couldn't start your camera" wording; anything else in it is the call
// provider's own error text, shown as received.
const CAMERA_START_FAILED = "camera_start_failed";

/**
 * Captures a single frame of the current tab via the Screen Capture API and
 * downloads it as a PNG. Daily's call UI renders inside a cross-origin
 * iframe (see CallFrame), so its pixels can't be read with a plain
 * <canvas>.drawImage of the page — grabbing the tab itself is the only way
 * to screenshot it short of a full custom (non-prebuilt) video UI.
 */
async function captureScreenshot(filenameHint: string) {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
    const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${filenameHint}-${Date.now()}.png`;
    a.click();
    URL.revokeObjectURL(url);
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

/** Host-broadcasts/viewers-watch live room, plus up to MAX_LIVE_STAGE guest/co-host stage slots (see joinLiveStream's owner_only_broadcast + permissions.canSend). The host and co-hosts can invite people onto the stage; an invitee sees Accept / Decline here. */
export function LiveStreamRoom({
  liveStreamId,
  isHost,
  title,
  initiallyEnded,
  initialRole,
  recordingAutoPostAvailable,
  giftsEnabled = false,
  giftHost = null,
  challengesEnabled = false,
  fromInvite = false,
  selectedAudience = false,
  notInvited = 0,
}: {
  /** How many of the people the host picked couldn't be invited at the start (from `?notInvited=`); host only. */
  notInvited?: number;
  /** The stream is for "Only the people I selected" (LiveStream.selectedOnly): inviting someone also lets them watch. */
  selectedAudience?: boolean;
  /** Opened from a stage invite's push or bell row (`?invite=1`): if that invite can't be answered any more, say why. */
  fromInvite?: boolean;
  liveStreamId: string;
  isHost: boolean;
  title: string;
  initiallyEnded: boolean;
  /** Computed by the caller as `!liveStream.targetUserId` (see src/app/live/[id]/page.tsx) — a stream started with one specific person can never auto-post its recording (there's no Post visibility tier for "private to exactly one other person"), so the "Record & Post" button isn't offered at all for one. requestLiveStreamRecordingPost re-checks this server-side regardless. */
  recordingAutoPostAvailable: boolean;
  /** Set only from a `?role=` deep link (see src/app/live/[id]/page.tsx) — e.g. LiveStreamFeedCard's Watch/Guest/Co-host buttons on Home. Skips the "choosing" screen entirely and auto-joins with this role instead, the same way isHost already auto-joins the host. Ignored for the host (isHost's own auto-join always wins — they're never shown a role choice regardless). Omitted for every other entry point (the existing "Live now" strip, a notification link, ...), which still get the normal choosing screen exactly as before. */
  initialRole?: Role;
  /** Digital gifts are on for the viewer (giftsEnabledFor): gift effects play over the stream. */
  giftsEnabled?: boolean;
  /** Set when the viewer may send the host a gift from here (gifts on for both; never for the host themself). */
  giftHost?: { id: string; name: string | null } | null;
  /** Challenges are on for the viewer (challengesEnabledFor): the challenge panel and its winner moments. */
  challengesEnabled?: boolean;
}) {
  const { locale, t } = useLiveText();
  // Bumped by a "gift" live-stream signal (and by a full refetch): LiveGiftLayer asks which effects to play.
  const [giftSignal, setGiftSignal] = useState(0);
  // Bumped by a "challenge" live-stream signal (and by a full refetch): the challenge panel and the winner moments.
  const [challengeSignal, setChallengeSignal] = useState(0);
  const { isGuest, promptSignUp } = useGuestPreview();
  const [phase, setPhase] = useState<"choosing" | "joining" | "active" | "error">(
    initiallyEnded ? "error" : isHost || initialRole ? "joining" : "choosing",
  );
  const [active, setActive] = useState<ActiveRoom | null>(null);
  const [role, setRole] = useState<Role>("VIEWER");
  const [error, setError] = useState<string | null>(initiallyEnded ? "not_found" : null);
  const [viewerCount, setViewerCount] = useState(0);
  const [stageCount, setStageCount] = useState(0);
  const [stageCapacity, setStageCapacity] = useState(MAX_LIVE_STAGE);
  const [recording, setRecording] = useState(false);
  // Feedback for the "Record & Post" button specifically — the request to
  // auto-post happens in a Daily event handler well after the tap, so
  // without this a failure (or even the success) would be completely
  // invisible to the host until they noticed a post that never appeared.
  const [autoPostNotice, setAutoPostNotice] = useState<AutoPostNotice | null>(null);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [showRecordings, setShowRecordings] = useState(false);
  const [fetchingLinkId, setFetchingLinkId] = useState<string | null>(null);
  const [screenshotBusy, setScreenshotBusy] = useState(false);
  // Non-null while this participant has asked for a stage slot and the host
  // hasn't decided yet — drives the "waiting for approval" banner below.
  const [pendingStageRole, setPendingStageRole] = useState<StageRole | null>(null);
  const [cancellingRequest, setCancellingRequest] = useState(false);
  // Shown once, right at the moment a pending request flips to DECLINED (see
  // the PENDING→DECLINED transition check in refetch below) — not derived
  // straight from server state, since that would keep re-showing it forever
  // on every subsequent refetch.
  const [declinedNotice, setDeclinedNotice] = useState(false);
  // Host-only: who's currently asking for a stage slot.
  const [stageRequests, setStageRequests] = useState<StageRequest[]>([]);
  const [respondingRequestId, setRespondingRequestId] = useState<string | null>(null);
  // Host / co-host: open invites to the stage, and the Invite sheet (picker, sending, its outcome).
  const [openInvites, setOpenInvites] = useState<OpenInvite[]>([]);
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [invitePicks, setInvitePicks] = useState<LiveInviteCandidate[]>([]);
  const [sendingInvites, setSendingInvites] = useState(false);
  const [inviteOutcome, setInviteOutcome] = useState<{ sent: number; notSent: number } | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [cancellingInviteId, setCancellingInviteId] = useState<string | null>(null);
  // Invitee: their open invite to this stage (Accept / Decline), and the answer in flight or its error.
  const [myInvite, setMyInvite] = useState<MyInvite | null>(null);
  const [answeringInvite, setAnsweringInvite] = useState(false);
  const [inviteAnswerError, setInviteAnswerError] = useState<string | null>(null);
  // Opened from an invite that can't be answered any more (cancelled, expired, answered, the live over): why.
  const [inviteGone, setInviteGone] = useState<LiveInviteGone | null>(null);
  // People picked in the Go live sheet that couldn't be invited (count only), shown once to the host.
  const [notInvitedShown, setNotInvitedShown] = useState(notInvited);
  // Whether this page has shown an open invite (so one withdrawn while it's open is explained too), and whether it was
  // answered here (then the settled invite needs no note).
  const hadInviteRef = useRef(false);
  const answeredHereRef = useRef(false);
  const [comments, setComments] = useState<StreamComment[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [sendingComment, setSendingComment] = useState(false);
  // True once this participant's own camera/mic have actually started
  // sending (see the isHost===false effect below) — drives a manual
  // "Turn on camera & mic" fallback button for approved guests/co-hosts.
  // The automatic attempt in that effect fires from a Daily event handler,
  // not a direct tap, and some browsers (this app's own Android WebView
  // very much included) silently refuse to prompt for camera/mic
  // permission outside a real user gesture — this button exists so there's
  // always one available rather than leaving someone stuck approved but
  // silently camera-off with no way to fix it themselves.
  const [localMediaStarted, setLocalMediaStarted] = useState(false);
  // setLocalVideo/setLocalAudio return no promise, so a getUserMedia
  // failure inside them (permission denied, camera in use by another app,
  // no camera present, etc.) would otherwise be invisible — surfaced to
  // the affected guest/co-host near the "turn on camera & mic" button (see
  // the onCameraError listener and startMyCamera's own reconnect-failure
  // catch below) instead of leaving them stuck with no feedback.
  const [cameraStartError, setCameraStartError] = useState<string | null>(null);
  const [reactionPickerOpen, setReactionPickerOpen] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<{ id: string; emoji: string }[]>([]);
  const router = useRouter();
  const { dailyCall, startSession, reconnectingRef } = useCallSession();
  const lastRequestStatusRef = useRef<"PENDING" | "APPROVED" | "DECLINED" | null>(null);
  // Which of the two record buttons started the recording that's about to
  // begin. A ref, not state: it's read from a Daily event handler, and the
  // choice is deliberately frozen at record-start time — it can't be changed
  // retroactively for a recording already in progress.
  const wantsAutoPostRef = useRef(false);
  const lastCommentIdRef = useRef<string | undefined>(undefined);
  // The role the last join asked for, so "Try again" on a full stream (stream_full) asks for the same thing again.
  const lastJoinRoleRef = useRef<StageRole | undefined>(undefined);
  const commentsEndRef = useRef<HTMLDivElement>(null);

  // Split from doJoin below: this only fires the request and reacts to its
  // result inside the .then() callback, so the effect that calls it (for the
  // host's auto-join) never sets state synchronously in the effect body —
  // just from that async callback, which is the pattern React's hooks lint
  // rule wants.
  const requestJoin = useCallback(
    (selectedRole?: StageRole) => {
      // Watching a live stream joins its video room (a viewer token, a viewer count): members only. A guest preview
      // session (src/lib/guest-preview.ts) gets the sign-up sheet instead.
      if (isGuest) {
        promptSignUp();
        return;
      }
      lastJoinRoleRef.current = selectedRole;
      joinLiveStream(liveStreamId, selectedRole)
        .then((result) => {
          if (result.error || !result.roomUrl || !result.token) {
            setError(result.error ?? "unknown");
            setPhase("error");
            return;
          }
          setRole(result.role ?? "VIEWER");
          setPendingStageRole(result.pendingStageRequest ?? null);
          setDeclinedNotice(false);
          setActive({ roomUrl: result.roomUrl, token: result.token });
          setPhase("active");
        })
        .catch((err) => {
          // A rejected call (network drop, or the Server Action itself
          // throwing — e.g. a transient DB hiccup, see live-streams.ts's
          // own hardening) used to leave this screen stuck on "Joining
          // live stream…" forever, since nothing here ever ran without a
          // .catch(). Confirmed live: a real user's screen sat on that
          // loading text indefinitely with no way forward but leaving the
          // page. Route it through the same error phase as a normal
          // {error: ...} result, with a retry action, instead.
          //
          // A stale Server Action id (this tab's been open since before a
          // redeploy) is its own case, not ordinary flakiness — retrying
          // never helps, only a refresh does, since the old action id will
          // never be found again. post-composer.tsx hit this exact failure
          // mode first ("the entire cause of a burst of 'couldn't reach the
          // server' reports during a run of back-to-back deploys" per
          // looksLikeStaleServerActionError's comment in stale-build.ts) — same fix here.
          setError(looksLikeStaleServerActionError(err) ? "stale_deployment" : "network");
          setPhase("error");
        });
    },
    [liveStreamId, isGuest, promptSignUp],
  );

  function doJoin(selectedRole?: StageRole) {
    setPhase("joining");
    requestJoin(selectedRole);
  }

  useEffect(() => {
    if (initiallyEnded) return;
    if (isHost) {
      requestJoin();
    } else if (initialRole) {
      // VIEWER has no stage role to pass through — requestJoin's own
      // `selectedRole` param is StageRole | undefined, exactly matching
      // doJoin()'s plain "Watch" call below.
      requestJoin(initialRole === "VIEWER" ? undefined : initialRole);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveStreamId, initiallyEnded, isHost, initialRole]);

  function doCancelRequest() {
    if (cancellingRequest) return;
    setCancellingRequest(true);
    cancelStageRequest(liveStreamId)
      .then(() => {
        setCancellingRequest(false);
        setPendingStageRole(null);
        lastRequestStatusRef.current = null;
      })
      // Without this, a rejected call left `cancellingRequest` true
      // forever — the Cancel button permanently disabled with no way to
      // retry short of leaving the page. Same class of bug as
      // requestJoin's missing .catch() above: just re-enable and let them
      // try again.
      .catch(() => setCancellingRequest(false));
  }

  function respondToRequest(requestId: string, approve: boolean) {
    if (respondingRequestId) return;
    setRespondingRequestId(requestId);
    respondToStageRequest(requestId, approve)
      .then((result) => {
        setRespondingRequestId(null);
        // Drop it from the list optimistically either way — a "stage_full"
        // rejection on approve still means this particular request is done
        // (declined by capacity), and the next refetch will re-add it if
        // that assumption was somehow wrong.
        if (!result.error || result.error === "stage_full") {
          setStageRequests((prev) => prev.filter((r) => r.id !== requestId));
        }
      })
      // Same reasoning as doCancelRequest above — a rejected call must
      // still clear respondingRequestId, or these Approve/Decline buttons
      // stay disabled forever for this request.
      .catch(() => setRespondingRequestId(null));
  }

  function sendInvites() {
    if (sendingInvites || invitePicks.length === 0) return;
    setSendingInvites(true);
    setInviteError(null);
    setInviteOutcome(null);
    inviteToLiveStream(
      liveStreamId,
      invitePicks.map((p) => p.id),
    )
      .then((result) => {
        setSendingInvites(false);
        if (result.error) {
          setInviteError(result.error);
          return;
        }
        setInviteOutcome({ sent: result.invited.length, notSent: result.refused.length });
        setInvitePicks([]);
        fetchStage().catch(() => {});
      })
      .catch(() => {
        setSendingInvites(false);
        setInviteError("other");
      });
  }

  function cancelInvite(inviteeId: string) {
    if (cancellingInviteId) return;
    setCancellingInviteId(inviteeId);
    cancelLiveInvite(liveStreamId, inviteeId)
      .then((result) => {
        setCancellingInviteId(null);
        if (!result.error) setOpenInvites((prev) => prev.filter((i) => i.user.id !== inviteeId));
      })
      .catch(() => setCancellingInviteId(null));
  }

  /**
   * The invitee answers. Accepting takes a stage seat on the server; someone still choosing then joins straight onto
   * the stage as a guest, and someone already watching is moved there by the role-change reconnect below once the
   * next stage fetch reads their new GUEST role.
   */
  function answerInvite(accept: boolean) {
    if (answeringInvite) return;
    // Accepting while another session is going (a call, another live stream, a Collab or voice room, an outgoing
    // ring) asks "Do you want to end current session and answer?" first (src/lib/session-switch.ts). Keep current:
    // the invite is just left open, nothing is answered or joined. This stream's own session (watching it, then being
    // moved to the stage) is not "another session".
    if (accept) {
      const verdict = sessionSwitch.arrive({
        key: `live:${liveStreamId}`,
        kind: "liveInvite",
        name: myInvite?.inviter.name ?? null,
        video: true,
        keep: () => {},
        join: () => answerInviteNowRef.current(true),
      });
      if (verdict !== "proceed") return;
    }
    answerInviteNow(accept);
  }

  function answerInviteNow(accept: boolean) {
    if (answeringInvite) return;
    setAnsweringInvite(true);
    setInviteAnswerError(null);
    answeredHereRef.current = true;
    setInviteGone(null);
    respondToLiveInvite(liveStreamId, accept)
      .then((result) => {
        setAnsweringInvite(false);
        if (result.error) {
          setInviteAnswerError(result.error);
          // An invite that's gone can't be answered again; a full stage leaves it open to try once more.
          if (result.error !== "stage_full" && result.error !== "rate_limited") setMyInvite(null);
          return;
        }
        setMyInvite(null);
        if (!accept) return;
        if (phase === "choosing" || phase === "error") {
          doJoin("GUEST");
        } else {
          fetchStage().catch(() => {});
        }
      })
      .catch(() => {
        setAnsweringInvite(false);
        setInviteAnswerError("other");
      });
  }
  // "End and answer" runs this once the other session is gone, with this render's latest state (phase).
  const answerInviteNowRef = useRef(answerInviteNow);
  useEffect(() => {
    answerInviteNowRef.current = answerInviteNow;
  });

  // The full refetch, split into the four independent fetches it's made of so
  // a realtime signal can re-run only the one its `kind` is about (see
  // handleSignal below) instead of all four for every viewer on every event.
  const fetchViewerCount = useCallback(async () => {
    const { count, stageCount: sc, stageCapacity: cap } = await getLiveStreamViewerCount(liveStreamId);
    setViewerCount(count);
    setStageCount(sc);
    setStageCapacity(cap);
  }, [liveStreamId]);

  // The only one of the four that leaves our own infrastructure — a Daily
  // REST call per caller — so it's deliberately never tied to comment/
  // presence/stage signals. See RECORDINGS_REFETCH_DELAYS_MS for what
  // refreshes it mid-stream instead.
  const fetchRecordings = useCallback(async () => {
    const { recordings: recs } = await listLiveStreamRecordings(liveStreamId);
    setRecordings(recs);
  }, [liveStreamId]);

  // Coalesced: at most one comments fetch in flight, plus exactly one more
  // afterwards if any signals landed meanwhile — a burst of N comments costs
  // this client two fetches, not N. Every caller goes through this (the full
  // refetch included), which is also what stops two overlapping fetches
  // reading the same lastCommentIdRef cursor and appending the same comments
  // twice.
  const [coalesceComments] = useState(createCoalescer);
  const fetchComments = useCallback(
    () =>
      coalesceComments(async () => {
        const { comments: fresh } = await getLiveStreamComments(liveStreamId, lastCommentIdRef.current);
        if (fresh.length > 0) {
          lastCommentIdRef.current = fresh[fresh.length - 1]!.id;
          setComments((prev) => [...prev, ...fresh].slice(-100));
        }
      }),
    [liveStreamId, coalesceComments],
  );

  const fetchStage = useCallback(async () => {
    if (isHost) {
      const [{ requests }, { invites }] = await Promise.all([
        getLiveStreamStageRequests(liveStreamId),
        getLiveStreamInvites(liveStreamId),
      ]);
      setStageRequests(requests);
      setOpenInvites(invites);
    } else {
      const status = await getMyLiveStreamStatus(liveStreamId);
      setRole(status.role);
      // A guest-preview session can't invite or be invited (the member-only actions below would refuse it).
      if (!isGuest) {
        const [{ invites }, mine] = await Promise.all([
          status.role === "COHOST" ? getLiveStreamInvites(liveStreamId) : { invites: [] },
          status.role === "VIEWER" ? getMyLiveInvite(liveStreamId) : { invite: null, gone: null },
        ]);
        setOpenInvites(invites);
        setMyInvite(mine.invite);
        if (mine.invite) hadInviteRef.current = true;
        if ((fromInvite || hadInviteRef.current) && !answeredHereRef.current) setInviteGone(mine.gone);
      }
      const prevStatus = lastRequestStatusRef.current;
      lastRequestStatusRef.current = status.requestStatus;
      if (status.requestStatus === "PENDING") {
        setPendingStageRole(status.requestedRole);
      } else {
        setPendingStageRole(null);
        if (status.requestStatus === "DECLINED" && prevStatus === "PENDING") {
          setDeclinedNotice(true);
        }
      }
    }
  }, [liveStreamId, isHost, isGuest, fromInvite]);

  const refetch = useCallback(async () => {
    await Promise.all([fetchViewerCount(), fetchRecordings(), fetchComments(), fetchStage()]);
  }, [fetchViewerCount, fetchRecordings, fetchComments, fetchStage]);

  // Joins/leaves are the one signal that scales with audience size rather
  // than with what anyone in the room did (a Home feed card's preview is a
  // join too — see live-stream-preview-embed.tsx), so the count they drive
  // is throttled per client; the trailing run is what keeps the number shown
  // correct once the churn settles, just up to PRESENCE_REFETCH_INTERVAL_MS
  // late.
  const viewerCountThrottle = useMemo(
    () =>
      createTrailingThrottle(() => {
        // Fired from a timer, so nothing upstream catches a rejection — a
        // transient blip here just waits for the next presence signal.
        fetchViewerCount().catch(() => {});
      }, PRESENCE_REFETCH_INTERVAL_MS),
    [fetchViewerCount],
  );
  useEffect(() => () => viewerCountThrottle.cancel(), [viewerCountThrottle]);

  // Every publish onto this liveStreamId's channel carries a `kind` (see
  // actions/live-streams.ts + live-stream-signal.ts). No recognizable kind —
  // the focus-regain resync's null payload, a server still on the old code
  // mid-deploy, a kind newer than this tab's cached JS — is always the full
  // refetch, exactly what every signal used to do.
  const handleSignal = useCallback(
    async (payload: unknown) => {
      switch (liveStreamSignalKind(payload)) {
        case "comment":
          await fetchComments();
          return;
        case "presence":
          viewerCountThrottle.trigger();
          return;
        case "stage":
          // Not throttled: stage changes are rare, host-driven, and an
          // approval moves someone between the two counts shown.
          await Promise.all([fetchViewerCount(), fetchStage()]);
          return;
        case "gift":
          // A digital gift arrived: only the effect layer refetches (and only if gifts are on for this viewer).
          if (giftsEnabled) setGiftSignal((n) => n + 1);
          return;
        case "challenge":
          // A challenge changed (Gift Universe Phase B): the panel and the winner-moment layer refetch.
          if (challengesEnabled) setChallengeSignal((n) => n + 1);
          return;
        default:
          if (giftsEnabled) setGiftSignal((n) => n + 1);
          if (challengesEnabled) setChallengeSignal((n) => n + 1);
          await refetch();
      }
    },
    [fetchComments, viewerCountThrottle, fetchViewerCount, fetchStage, refetch, giftsEnabled, challengesEnabled],
  );

  // Fires immediately once joined (still needed since a realtime subscription
  // alone only reports *new* signals, not current state) and on every
  // realtime "changed" event from here on, narrowed by handleSignal above.
  // Ref indirection avoids a "setState synchronously within an effect" lint
  // false-positive, same pattern as every other realtime migration in this
  // app.
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  });
  useEffect(() => {
    if (phase !== "joining") refetchRef.current();
  }, [phase]);
  useRealtimeEvent(phase !== "joining" ? REALTIME_CHANNELS.liveStream(liveStreamId) : null, "changed", handleSignal);

  // Independent of the above — a plain "I'm still here" keepalive for the
  // end-inactive-streams cron, not something a realtime event can stand in
  // for (see HEARTBEAT_INTERVAL_MS's own comment). Runs for the host and any
  // COHOST only, same as before.
  useEffect(() => {
    if (phase === "joining" || !(isHost || role === "COHOST")) return undefined;
    // A missed beat is fine (the next one is a minute away; the cutoff is 30).
    const interval = setInterval(() => {
      // A page left behind by a deploy can't beat at all: the banner says to reload after the live (never during it).
      recordLiveStreamHeartbeat(liveStreamId).catch(noteStaleActionError);
    }, HEARTBEAT_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [phase, isHost, role, liveStreamId]);

  // The token this session originally joined the Daily room with (see
  // requestJoin/joinLiveStream) is a plain viewer token — not a meeting
  // owner. In this room's owner_only_broadcast config, Daily's prebuilt UI
  // gates its entire "you're joining as a viewer, camera/mic will remain
  // off" screen on owner status specifically, confirmed live: neither the
  // host's dailyCall.updateParticipant({ updatePermissions: { canSend } })
  // nor a reissued token with permissions.canSend: true (a non-owner) ever
  // changed it — the welcome screen came right back on reconnect either
  // way, no camera. Only is_owner: true (see createMeetingToken) actually
  // lifts it, which is why joinLiveStream now grants it to approved
  // GUEST/COHOST stage members. The moment refetch() above notices the host
  // approved us (role flips from VIEWER to GUEST/COHOST), fetching a fresh
  // is_owner token and reconnecting with it is what actually starts the
  // camera.
  //
  // Three dead ends already ruled out live, in order:
  // 1. Routing the new token through requestJoin/setActive/startSession —
  //    that feeds it into the shared call-session's `session` state, which
  //    GlobalCallFrame turns into a changed `token` prop on <CallFrame>,
  //    tearing down and recreating the whole Daily iframe. Confirmed live
  //    this went wrong: the guest's screen went fully black and they
  //    vanished from the host's participant list — the iframe never
  //    resurfaced.
  // 2. Calling dailyCall.join() again directly while already joined,
  //    without leaving first — confirmed unsupported by Daily's own docs
  //    (their npm changelog explicitly documents leave()-then-join() as the
  //    only supported way to rejoin an existing call instance); live
  //    testing matched that exactly — no error, but also no change at all.
  // 3. Reissuing a token with permissions.canSend: true but is_owner still
  //    false — the underlying permission model docs suggest this should
  //    work, but owner_only_broadcast's prebuilt-UI gate empirically
  //    doesn't respond to it; the "you're a viewer" screen came right back.
  //
  // leave() then join(), on the same still-mounted call object, is Daily's
  // actual documented pattern — but leave() fires "left-meeting", which
  // GlobalCallFrame's onLeave wires straight to endSession() (meant for a
  // real hangup). reconnectingRef (see call-session.tsx) is what tells
  // GlobalCallFrame this particular leave is the first half of an internal
  // reconnect, not a real one.
  const prevRoleRef = useRef<Role>(role);
  useEffect(() => {
    const prevRole = prevRoleRef.current;
    prevRoleRef.current = role;
    if (isHost || phase !== "active" || !dailyCall) return;
    if (prevRole !== "VIEWER" || (role !== "GUEST" && role !== "COHOST")) return;
    joinLiveStream(liveStreamId, role)
      .then((result) => {
        if (result.error || !result.roomUrl || !result.token) return;
        reconnectingRef.current = true;
        return dailyCall
          .leave()
          .then(() =>
            // activeSpeakerMode isn't sticky across a join() call on the
            // same instance — re-passing it here keeps this reconnect in
            // grid mode instead of it silently reverting to Daily's
            // speaker-spotlight default (see call-frame.tsx's join() call).
            dailyCall.join({ url: result.roomUrl, token: result.token, activeSpeakerMode: false }),
          )
          .then(() => {
            // Belt-and-suspenders: an is_owner token should already join
            // camera-on, but this guarantees it rather than assuming.
            dailyCall.setLocalVideo(true);
            dailyCall.setLocalAudio(true);
            setLocalMediaStarted(true);
          })
          .finally(() => {
            reconnectingRef.current = false;
          });
      })
      .catch((err: unknown) => {
        // A clean, fixed message — not err.message/String(err) — regardless
        // of what Daily's SDK actually threw.
        console.error("Daily camera start failed:", err);
        setCameraStartError(CAMERA_START_FAILED);
      });
  }, [role, isHost, phase, dailyCall, liveStreamId, reconnectingRef]);

  // Keeps the newest comment in view as they arrive, the same way a normal
  // chat thread does — this is a small always-visible strip, not something
  // someone scrolls back through, so there's no "stick to bottom only if
  // already there" logic to preserve a manual scroll-up like chat-thread.tsx
  // has for full conversations.
  useEffect(() => {
    commentsEndRef.current?.scrollIntoView({ block: "end" });
  }, [comments]);

  function startMyCamera() {
    if (!dailyCall) return;
    // startCamera() is a createCallObject()-only API ("only supported on
    // custom callObject instances" — confirmed live) and throws outright on
    // this app's prebuilt createFrame() instances. setLocalVideo/setLocalAudio
    // are the real API surface here; they return no promise, so the
    // "camera-error" listener below (not a .catch here) is what surfaces a
    // getUserMedia failure.
    dailyCall.setLocalVideo(true);
    dailyCall.setLocalAudio(true);
    setLocalMediaStarted(true);
  }

  // Broadcasts an ephemeral emoji reaction to everyone currently in the
  // Daily room via sendAppMessage (same mechanism collab-material.ts uses
  // to share a file mid-call) — no LiveStreamComment/DB row, this is a
  // fire-and-forget visual, not a persisted message. Replaces Daily's own
  // built-in reaction picker (now disabled, see createLiveStreamRoom in
  // daily.ts) with one this app can actually center and style, at the cost
  // of reactions only reaching people currently connected, not a durable
  // history the way comments are.
  function sendReaction(emoji: string) {
    setReactionPickerOpen(false);
    setFloatingReactions((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, emoji }]);
    dailyCall?.sendAppMessage({ type: "live-reaction", emoji }, "*");
  }

  function sendComment() {
    const content = commentDraft.trim();
    if (!content || sendingComment) return;
    setSendingComment(true);
    const fd = new FormData();
    fd.set("content", content);
    sendLiveStreamComment(liveStreamId, fd)
      .then((result) => {
        setSendingComment(false);
        if (!result.error) setCommentDraft("");
      })
      .catch(() => setSendingComment(false));
  }

  // Daily's call-machine emits "camera-error" specifically for a
  // getUserMedia failure inside setLocalVideo/setLocalAudio (see
  // cameraStartError's own comment above) — this is what actually catches
  // it and tells the affected guest why their camera never turned on,
  // instead of leaving the button silently do nothing.
  useEffect(() => {
    if (!dailyCall) return;
    function onCameraError(ev: { errorMsg?: { errorMsg?: string } }) {
      setCameraStartError(ev.errorMsg?.errorMsg ?? "camera-error (no message)");
    }
    dailyCall.on("camera-error", onCameraError);
    return () => {
      dailyCall.off("camera-error", onCameraError);
    };
  }, [dailyCall]);

  // Recording state used to live inside CallFrame's onRecordingChange prop —
  // now that CallFrame only renders once, globally (GlobalCallFrame), this
  // subscribes to the same Daily events directly via the shared call object.
  useEffect(() => {
    if (!dailyCall) return;
    // Typed structurally (not as DailyEventObjectRecordingStarted) for the
    // one field used here, same as this file's other Daily event handlers.
    function onStarted(ev: { recordingId?: string }) {
      setRecording(true);
      // This is the only point the recording's own Daily id exists — the
      // "Record & Post" choice can't be registered server-side before this,
      // since there's nothing to register it against until the recording
      // actually starts. Cleared either way so a later plain "Record" never
      // inherits the flag.
      const wantsAutoPost = wantsAutoPostRef.current;
      wantsAutoPostRef.current = false;
      if (!wantsAutoPost) return;
      if (!ev.recordingId) {
        console.error("recording-started carried no recordingId — can't auto-post this recording");
        setAutoPostNotice({ ok: false, code: "failed" });
        return;
      }
      requestLiveStreamRecordingPost(liveStreamId, ev.recordingId)
        .then((result) => {
          if (result.error) {
            console.error("requestLiveStreamRecordingPost failed:", result.error);
            setAutoPostNotice({ ok: false, code: "failed" });
            return;
          }
          setAutoPostNotice({ ok: true, code: "set" });
        })
        .catch((err: unknown) => {
          console.error("requestLiveStreamRecordingPost failed:", err);
          setAutoPostNotice({ ok: false, code: "failed" });
        });
    }
    const recordingsTimers: ReturnType<typeof setTimeout>[] = [];
    function onStopped() {
      setRecording(false);
      // See RECORDINGS_REFETCH_DELAYS_MS — this is what picks up the
      // just-stopped recording once Daily has finished processing it.
      for (const delay of RECORDINGS_REFETCH_DELAYS_MS) {
        recordingsTimers.push(
          setTimeout(
            () => {
              fetchRecordings().catch(() => {});
            },
            delay + Math.random() * RECORDINGS_REFETCH_JITTER_MS,
          ),
        );
      }
    }
    dailyCall.on("recording-started", onStarted);
    dailyCall.on("recording-stopped", onStopped);
    return () => {
      dailyCall.off("recording-started", onStarted);
      dailyCall.off("recording-stopped", onStopped);
      recordingsTimers.forEach(clearTimeout);
    };
  }, [dailyCall, liveStreamId, fetchRecordings]);

  // Other participants' reactions arrive as app-messages (see sendReaction
  // above) — this is what actually shows them float up on everyone else's
  // screen, not just the sender's own optimistic add.
  useEffect(() => {
    if (!dailyCall) return;
    function onAppMessage(ev: { data: unknown }) {
      const data = ev.data as { type?: string; emoji?: string } | null;
      if (data?.type !== "live-reaction" || typeof data.emoji !== "string") return;
      setFloatingReactions((prev) => [...prev, { id: `${Date.now()}-${Math.random()}`, emoji: data.emoji! }]);
    }
    dailyCall.on("app-message", onAppMessage);
    return () => {
      dailyCall.off("app-message", onAppMessage);
    };
  }, [dailyCall]);

  async function handleLeave() {
    // Left to accept a stage invite on another live stream (session-switch.ts): the person stays on that stream's
    // page, where the invite is being answered, instead of being sent Home.
    const forInvite = sessionSwitch.isLeavingFor("liveInvite");
    try {
      if (isHost) {
        await endLiveStream(liveStreamId);
      } else {
        await leaveLiveStream(liveStreamId);
      }
    } catch (err) {
      // The session is already over on this device; a failed server call must not leave the person on a dead room.
      // The server catches up (end-inactive-streams cron, viewer rows expire).
      console.error("leave/end live stream failed:", err);
    }
    setActive(null);
    if (!forInvite) leaveRoomOnce();
  }

  // Shows the page the room was opened from (a step back) or Home (a replace of the room): never a pushed duplicate
  // (src/lib/live-leave-navigation.ts). Once per room visit however many leave paths (Leave, End, an ejected guest,
  // the error screen's button) get here; cleared when a new session starts.
  const leftRoomRef = useRef(false);
  function leaveRoomOnce() {
    if (leftRoomRef.current) return;
    leftRoomRef.current = true;
    leaveLiveRoom(router);
  }

  // Hands the fullscreen/minimizable UI off to the root-mounted
  // GlobalCallFrame the moment we've joined the room (see call-session.tsx)
  // — LiveStreamRoom's own stage/chat/recording controls below stay
  // rendered as independently `fixed` overlays, which stack correctly on
  // top of GlobalCallFrame's video by z-index alone regardless of not being
  // DOM-nested inside it.
  useEffect(() => {
    if (!active) return;
    leftRoomRef.current = false;
    startSession({
      key: `live:${liveStreamId}`,
      roomUrl: active.roomUrl,
      token: active.token,
      type: "VIDEO",
      activeSpeakerMode: false,
      renderer: "custom",
      label: title,
      onLeave: handleLeave,
      isHost,
      usesMic: isHost || role !== "VIEWER",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.roomUrl, active?.token, liveStreamId]);

  /**
   * One recording at a time, driven by the single `recording` boolean — the
   * two record buttons are alternate ways to start/stop that same recording,
   * not two independent ones. `autoPost` only sets the flag the
   * recording-started handler above reads; both paths go through the exact
   * same Daily startRecording()/stopRecording() calls.
   */
  function toggleRecording(autoPost = false) {
    if (!dailyCall) return;
    if (recording) {
      dailyCall.stopRecording();
      return;
    }
    wantsAutoPostRef.current = autoPost;
    setAutoPostNotice(null);
    try {
      dailyCall.startRecording();
    } catch (err) {
      // No recording-started event will fire to clear the flag if the start
      // itself failed (plan limits, a recording already running) — a later
      // plain "Record" must not inherit it.
      wantsAutoPostRef.current = false;
      console.error("Daily startRecording failed:", err);
      if (autoPost) setAutoPostNotice({ ok: false, code: "recordFailed" });
    }
  }

  async function handleScreenshot() {
    if (screenshotBusy) return;
    setScreenshotBusy(true);
    try {
      await captureScreenshot(title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "livestream");
    } catch {
      // user cancelled the screen-share picker, or the browser doesn't support it
    } finally {
      setScreenshotBusy(false);
    }
  }

  async function downloadRecording(recordingId: string) {
    setFetchingLinkId(recordingId);
    const result = await getLiveStreamRecordingLink(liveStreamId, recordingId);
    setFetchingLinkId(null);
    if (result.error || !result.url) return;
    window.open(result.url, "_blank", "noopener,noreferrer");
  }

  function renderRecordingsPanel(variant: "themed" | "dark") {
    if (recordings.length === 0) return null;
    const soft = variant === "dark" ? "text-white/70" : "text-foreground-soft";
    const border = variant === "dark" ? "border-white/20" : "border-line";
    return (
      <div className={`mt-3 border-t ${border} pt-3 text-start`}>
        <p className={`text-xs font-semibold uppercase tracking-wide ${soft}`}>{t.recordings.title}</p>
        <ul className="mt-1.5 space-y-1">
          {recordings.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 text-xs">
              <span className={soft}>{formatRecordingLabel(r, locale)}</span>
              <button
                type="button"
                disabled={fetchingLinkId === r.id}
                onClick={() => downloadRecording(r.id)}
                className={`flex shrink-0 items-center gap-1 rounded-md border ${border} px-2 py-1 font-medium hover:border-accent hover:text-accent disabled:opacity-50`}
              >
                <Download size={12} />
                {fetchingLinkId === r.id ? t.recordings.loading : t.recordings.getLink}
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  function renderInvitePrompt(variant: "themed" | "dark") {
    const dark = variant === "dark";
    const name = myInvite?.inviter.name ?? t.stage.someone;
    return (
      <div
        role="region"
        aria-label={myInvite ? format(t.invite.prompt, { name }) : undefined}
        className={`mb-4 rounded-xl p-3 text-start ${
          dark ? "hig-material-dark bg-black/80 text-white backdrop-blur-md" : "border border-line bg-surface"
        }`}
      >
        {myInvite && (
          <>
            <div className="flex items-center gap-2.5">
              <UserAvatar avatarUrl={myInvite.inviter.avatarUrl} name={myInvite.inviter.name} size={36} />
              <p className="min-w-0 text-sm font-medium">{format(t.invite.prompt, { name })}</p>
            </div>
            <p className={`mt-1.5 text-xs ${dark ? "text-white/70" : "text-foreground-soft"}`}>{t.invite.promptHint}</p>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                disabled={answeringInvite}
                onClick={() => answerInvite(true)}
                className="min-h-11 flex-1 rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
              >
                {t.invite.accept}
              </button>
              <button
                type="button"
                disabled={answeringInvite}
                onClick={() => answerInvite(false)}
                className={`min-h-11 flex-1 rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50 ${
                  dark ? "border-white/30" : "border-line hover:border-accent hover:text-accent"
                }`}
              >
                {t.invite.decline}
              </button>
            </div>
          </>
        )}
        {!myInvite && !inviteAnswerError && inviteGone && (
          <div className="flex items-start justify-between gap-2">
            <p role="status" className={`text-xs ${dark ? "text-white" : "text-foreground-soft"}`}>
              {t.invite.gone[inviteGone]}
            </p>
            <button
              type="button"
              onClick={() => setInviteGone(null)}
              aria-label={t.dismiss}
              className="-m-1 shrink-0 p-2 opacity-80"
            >
              <X size={12} />
            </button>
          </div>
        )}
        {inviteAnswerError && (
          <div className={`flex items-start justify-between gap-2 ${myInvite ? "mt-2" : ""}`}>
            <p role="alert" className={`text-xs ${dark ? "text-white" : "text-danger"}`}>
              {byCode(t.invite.responseErrors, inviteAnswerError)}
            </p>
            {!myInvite && (
              <button
                type="button"
                onClick={() => setInviteAnswerError(null)}
                aria-label={t.dismiss}
                className="-m-1 shrink-0 p-2 opacity-80"
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        {myInvite && renderInvitePrompt("themed")}
        <p className="text-sm text-foreground-soft">
          {/* A stale invite tap on a live that is over: say so in the invite's own words, not as a failure. */}
          {fromInvite && error === "not_found" ? t.invite.gone.ended : byCode(t.errors, error)}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          {error === "stale_deployment" ? (
            // Retrying with the same "Try again" click would just hit the
            // exact same already-gone Server Action id again — only a real
            // reload picks up the new deployment's JS bundle.
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink"
            >
              {t.refresh}
            </button>
          ) : (
            // Most of what lands here (a dropped connection, the transient
            // DB hiccup live-streams.ts now guards against) is worth a
            // plain retry, not a trip back to Home — host retries the same
            // auto-join; a viewer/requester who arrived via a `?role=` deep
            // link (see initialRole) retries that same role, same as the
            // host; anyone else goes back to "choosing" since their exact
            // prior selection isn't tracked in state in that case.
            <button
              type="button"
              onClick={() => {
                setError(null);
                if (error === "stream_full") {
                  // The stream was at its viewer cap (live-viewer-cap.ts): one tap asks again for exactly what they
                  // asked for before. Nothing retries on its own.
                  setPhase("joining");
                  requestJoin(lastJoinRoleRef.current);
                } else if (isHost) {
                  setPhase("joining");
                  requestJoin();
                } else if (initialRole) {
                  setPhase("joining");
                  requestJoin(initialRole === "VIEWER" ? undefined : initialRole);
                } else {
                  setPhase("choosing");
                }
              }}
              className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-accent-ink"
            >
              {t.tryAgain}
            </button>
          )}
          <button
            type="button"
            onClick={leaveRoomOnce}
            className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:border-accent hover:text-accent"
          >
            {t.backHome}
          </button>
        </div>
        {renderRecordingsPanel("themed")}
      </div>
    );
  }

  if (phase === "choosing") {
    const stageFull = stageCount >= stageCapacity;
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        {(myInvite || inviteAnswerError || inviteGone) && renderInvitePrompt("themed")}
        <p dir="auto" className="break-words text-sm font-medium">{title}</p>
        <p className="mt-1 text-xs text-foreground-soft">
          {format(t.choosing.spots, { filled: stageCount, capacity: stageCapacity })}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => doJoin()}
            className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink"
          >
            {t.choosing.watch}
          </button>
          <button
            type="button"
            onClick={() => doJoin("GUEST")}
            className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:border-accent hover:text-accent"
          >
            {t.choosing.askGuest}
          </button>
          <button
            type="button"
            onClick={() => doJoin("COHOST")}
            className="rounded-lg border border-line px-3 py-2 text-sm font-medium hover:border-accent hover:text-accent"
          >
            {t.choosing.askCohost}
          </button>
        </div>
        <p className="mt-3 text-[0.6875rem] text-foreground-soft">
          {stageFull ? t.choosing.stageFull : t.choosing.approval}
        </p>
      </div>
    );
  }

  if (phase === "joining" || !active) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-foreground-soft">
        {isHost ? t.starting : t.joining}
      </div>
    );
  }

  const canRecord = isHost || role === "COHOST";
  // Host and co-hosts only; the server checks the same rule on every invite action.
  const canInvite = isHost || role === "COHOST";

  return (
    // Sheets, pickers and popups opened from the room (gift picker, challenges, the emoji picker) stack above its
    // controls (viewer layer) and GlobalCallFrame's Leave/Minimize bar (live-controls layer): src/lib/overlay-layers.ts.
    <OverlayLayerProvider z={OVERLAY_LAYERS.liveControls}>
      {/* A single wrapping flex row, not two independently `fixed` corners —
          the old left-anchored info pill and right-anchored button column
          had no shared container, so nothing stopped them overlapping once
          their combined content (title + counts + Record/Screenshot/stage-
          request panel) didn't fit side by side — confirmed on a real phone
          screenshot (~412px wide) where "0/3" ran straight into "Record"
          with no space between them. `flex-wrap` here means the right
          group drops to its own line below the left pill instead, at any
          viewport width, rather than painting on top of it. The top offset
          adds env(safe-area-inset-top) on top of the old fixed spacing —
          both native shells render edge-to-edge under the status bar/notch
          (see layout.tsx's viewportFit: "cover" comment), so a bare
          `top-3`/`top-14` placed these controls partly or fully behind the
          status bar/notch in the actual mobile app, even though they looked
          fine in an ordinary browser tab (which always reserves its own
          chrome above the page). env() is 0 anywhere that isn't
          edge-to-edge, so both of these are no-ops there. */}
      <div
        className="fixed inset-x-0 z-[var(--z-viewer)] flex flex-wrap items-start justify-between gap-2 px-3"
        style={{ top: "calc(0.75rem + env(safe-area-inset-top))" }}
      >
        <div className="flex flex-wrap items-center gap-3 rounded-full hig-material-dark bg-black/60 backdrop-blur-md px-3 py-1.5 text-xs text-white">
          <span className="flex items-center gap-1 font-semibold text-danger">
            <span className="h-1.5 w-1.5 rounded-full bg-danger" />
            {t.badge}
          </span>
          <span dir="auto" className="max-w-[40vw] truncate">{title}</span>
          <span className="flex items-center gap-1" title={t.watching}>
            <Eye size={12} />
            {viewerCount}
          </span>
          <span className="flex items-center gap-1" title={t.onStage}>
            <Users size={12} />
            {stageCount}/{stageCapacity}
          </span>
        </div>

        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canRecord && (
              <button
                type="button"
                onClick={() => toggleRecording(false)}
                title={recording ? t.stopRecording : t.record}
                aria-label={recording ? t.stopRecording : t.record}
                className={`flex h-9 w-9 items-center justify-center rounded-full text-white ${
                  recording ? "bg-danger" : "hig-material-dark bg-black/60 backdrop-blur-md"
                }`}
              >
                <RecordIcon size={14} className={recording ? "fill-white" : "fill-danger text-danger"} />
              </button>
            )}
            {/* "Record & Post": the same single recording as the button
                above, just flagged at start time to be auto-posted once it
                finishes processing. Host-only (not co-hosts, who can still
                use the plain Record button) — the Post is authored by the
                host, and requestLiveStreamRecordingPost is host-only checked
                anyway, so showing this to a co-host would just be a button
                that silently fails. Hidden entirely for a stream started
                with one specific person (recordingAutoPostAvailable). While
                a recording is already running the plain Record button above
                is the stop control, same as before, regardless of which one
                started it — so this one disappears rather than offering a
                second, confusable stop. The small home-feed badge on the
                record dot is the at-a-glance difference between the two. */}
            {isHost && recordingAutoPostAvailable && !recording && (
              <button
                type="button"
                onClick={() => toggleRecording(true)}
                title={t.recordAndPost}
                aria-label={t.recordAndPostLabel}
                className="relative flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
              >
                <RecordIcon size={14} className="fill-danger text-danger" />
                <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-ink">
                  <Home size={9} />
                </span>
              </button>
            )}
            {canInvite && (
              <button
                type="button"
                onClick={() => {
                  setInviteOutcome(null);
                  setInviteError(null);
                  setInviteSheetOpen(true);
                }}
                title={t.invite.inviteButton}
                aria-label={t.invite.inviteButton}
                className="relative flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
              >
                <UserPlus size={14} />
                {openInvites.length > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.5625rem] font-bold text-accent-ink">
                    {openInvites.length}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={screenshotBusy}
              onClick={handleScreenshot}
              title={t.screenshot}
              aria-label={t.screenshot}
              className="flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white disabled:opacity-50"
            >
              <Camera size={14} />
            </button>
            {recordings.length > 0 && (
              <button
                type="button"
                onClick={() => setShowRecordings((v) => !v)}
                title={format(t.recordings.count, { count: recordings.length })}
                aria-label={format(t.recordings.count, { count: recordings.length })}
                className="relative flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
              >
                <Download size={14} />
                <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[0.5625rem] font-bold text-accent-ink">
                  {recordings.length}
                </span>
              </button>
            )}
          </div>
          {autoPostNotice && (
            // Sits with the record controls it belongs to rather than
            // centered over the video — this is feedback on a button in this
            // group, and the center/bottom strips are already taken by the
            // stage-request, chat and reaction overlays.
            <div
              className={`flex w-72 max-w-[calc(100vw-1.5rem)] items-start gap-2 rounded-lg p-2.5 text-xs text-white ${
                autoPostNotice.ok ? "bg-black/80" : "bg-danger/90"
              }`}
            >
              <span className="min-w-0">{t.autoPost[autoPostNotice.code]}</span>
              <button
                type="button"
                onClick={() => setAutoPostNotice(null)}
                aria-label={t.dismiss}
                className="-m-1 shrink-0 p-2 text-white/80"
              >
                <X size={12} />
              </button>
            </div>
          )}
          {showRecordings && recordings.length > 0 && (
            <div className="w-72 max-w-[calc(100vw-1.5rem)] rounded-lg bg-black/80 p-3 text-white">
              {renderRecordingsPanel("dark")}
            </div>
          )}
          {isHost && stageRequests.length > 0 && (
            // max-w caps this at the viewport width (minus the same 0.75rem
            // margin used on both sides) so it can never overflow off-screen
            // on a narrow phone — w-72 is just the preferred width when
            // there's room for it.
            <div className="w-72 max-w-[calc(100vw-1.5rem)] rounded-lg bg-black/80 p-3 text-white">
              <p className="text-xs font-semibold uppercase tracking-wide text-white/70">
                {t.stage.waiting}
              </p>
              <ul className="mt-1.5 space-y-2.5">
                {stageRequests.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 truncate">
                      <bdi>{r.user.name ?? t.stage.someone}</bdi>
                      <span className="text-white/60"> · {t.stage.roles[r.role]}</span>
                    </span>
                    {/* Explicit 40px (h-10 w-10) tap targets — the icons
                        themselves are small, but on a real phone (not a
                        mouse cursor) the old p-1/12px-icon buttons were well
                        under Apple/Material's ~44px minimum touch target and
                        were genuinely hard to hit reliably in the mobile
                        app's WebView, stacked this close together next to
                        the Record/Screenshot controls. */}
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={respondingRequestId === r.id}
                        onClick={() => respondToRequest(r.id, true)}
                        title={t.stage.approve}
                        aria-label={r.user.name ? format(t.stage.approveName, { name: r.user.name }) : t.stage.approveRequest}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-50"
                      >
                        <Check size={18} />
                      </button>
                      <button
                        type="button"
                        disabled={respondingRequestId === r.id}
                        onClick={() => respondToRequest(r.id, false)}
                        title={t.stage.decline}
                        aria-label={r.user.name ? format(t.stage.declineName, { name: r.user.name }) : t.stage.declineRequest}
                        className="flex h-10 w-10 items-center justify-center rounded-full border border-white/30 text-white disabled:opacity-50"
                      >
                        <X size={18} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {!isHost && pendingStageRole && (
        <div
          className="fixed inset-x-0 z-[var(--z-viewer)] flex justify-center px-3"
          style={{ top: "calc(3.5rem + env(safe-area-inset-top))" }}
        >
          <div className="flex max-w-full items-center gap-2 rounded-full hig-material-dark bg-black/70 backdrop-blur-md px-3 py-1.5 text-xs text-white">
            <span className="min-w-0">
              {t.stage.pending[pendingStageRole]}
            </span>
            <button
              type="button"
              disabled={cancellingRequest}
              onClick={doCancelRequest}
              className="shrink-0 font-semibold text-white/80 underline disabled:opacity-50"
            >
              {t.stage.cancel}
            </button>
          </div>
        </div>
      )}

      {!isHost && (role === "GUEST" || role === "COHOST") && !localMediaStarted && (
        // The automatic attempt (see the isHost===false effect above) fires
        // from a Daily event callback, not a tap — several browsers,
        // Android WebView included, silently refuse to prompt for camera/
        // mic permission outside a real user gesture. This button is that
        // gesture, so being approved never leaves someone stuck camera-off
        // with no way to fix it themselves.
        <div
          className="fixed inset-x-0 z-[var(--z-viewer)] flex flex-col items-center gap-1 px-3"
          style={{ top: "calc(6.5rem + env(safe-area-inset-top))" }}
        >
          <button
            type="button"
            onClick={startMyCamera}
            className="rounded-full bg-accent px-4 py-1.5 text-xs font-semibold text-accent-ink"
          >
            {t.stage.turnOnMedia}
          </button>
          {cameraStartError && (
            <span className="max-w-[90vw] rounded-full bg-danger/90 px-3 py-1 text-xs text-white">
              {cameraStartError === CAMERA_START_FAILED ? t.stage.cameraFailed : cameraStartError}
            </span>
          )}
        </div>
      )}

      {/*
        Fiber-style live chat overlay — comments scroll up from a fixed
        point above the input, both left-anchored and width-capped rather
        than spanning the full screen. Two things it deliberately stays
        clear of, neither of which this app can move or resize (Daily's
        cross-origin prebuilt iframe): Daily's own bottom-center control
        tray (mute/camera/leave — hiding that isn't an option, it's the
        only way to mute/unmute during the stream) and GlobalCallFrame's
        own bottom-right Leave/Minimize buttons (live-controls layer). The
        `calc(7rem + env(safe-area-inset-bottom))` bottom offset sits this
        whole block above Daily's tray height rather than trying to dodge it
        horizontally, which would be guessing at a width this app has no way
        to measure. 7rem (bumped up from 4.5rem — confirmed live the smaller
        value overlapped the host's tray once it's showing labeled buttons,
        e.g. "Turn off / Mute / Record / More", not just bare icons) is
        still a guess at a height this app can't measure either, just a
        more generous one for the cross-origin iframe's tallest known
        tray variant. Also falls back to var(--safe-area-inset-bottom)
        alongside env() — see nav.tsx's comment on why the plain env()
        alone isn't reliable enough on Android here.
      */}
      <div
        className="pointer-events-none fixed inset-x-3 z-[var(--z-viewer)] flex flex-col items-start gap-2"
        style={{ bottom: "calc(7rem + max(env(safe-area-inset-bottom), var(--safe-area-inset-bottom, 0px)))" }}
      >
        <div className="max-h-[32vh] w-full max-w-[75%] overflow-y-auto sm:max-w-xs">
          <div className="flex flex-col gap-1.5">
            {comments.map((c) => (
              <div
                key={c.id}
                className="w-fit max-w-full rounded-xl hig-material-dark bg-black/50 backdrop-blur-md px-2.5 py-1.5 text-xs text-white"
              >
                <bdi className="font-semibold">{c.author.name ?? t.chat.someone}</bdi>{" "}
                <bdi className="break-words">{c.content}</bdi>
              </div>
            ))}
            <div ref={commentsEndRef} />
          </div>
        </div>
        <form
          action={() => sendComment()}
          className="pointer-events-auto flex w-full max-w-[75%] items-center gap-1.5 sm:max-w-xs"
        >
          <input
            value={commentDraft}
            onChange={(e) => setCommentDraft(e.target.value)}
            maxLength={300}
            placeholder={t.chat.placeholder}
            aria-label={t.chat.label}
            dir="auto"
            className="min-w-0 flex-1 rounded-full hig-material-dark bg-black/50 backdrop-blur-md px-3 py-1.5 text-xs text-white placeholder-white/60 outline-none focus:bg-black/70"
          />
          <button
            type="submit"
            disabled={!commentDraft.trim() || sendingComment}
            aria-label={t.chat.send}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink disabled:opacity-50"
          >
            <Send size={14} className="rtl:-scale-x-100" />
          </button>
        </form>
      </div>

      {/*
        Centered reaction trigger + floating display — replaces Daily's own
        built-in reactions (now disabled in createLiveStreamRoom) with one
        this app fully controls, since the whole point was to have it
        actually centered rather than wherever Daily's cross-origin iframe
        happened to place it. Sits centered horizontally at the same bottom
        offset as the chat overlay, so it reads as a deliberate second
        control next to it rather than competing for the same corner.
      */}
      <div
        className="pointer-events-none fixed inset-x-0 z-[var(--z-viewer)] flex flex-col items-center gap-2"
        style={{ bottom: "calc(7rem + max(env(safe-area-inset-bottom), var(--safe-area-inset-bottom, 0px)))" }}
      >
        <div className="flex h-16 flex-col-reverse items-center overflow-hidden">
          {floatingReactions.map((r) => (
            <span
              key={r.id}
              className="reaction-float text-2xl"
              onAnimationEnd={() => setFloatingReactions((prev) => prev.filter((f) => f.id !== r.id))}
            >
              {r.emoji}
            </span>
          ))}
        </div>
        <div className="pointer-events-auto relative flex items-center gap-2">
          {reactionPickerOpen && (
            <div className="chrome-scale absolute bottom-full mb-2 flex -translate-x-1/2 items-center gap-1 rounded-full hig-material-dark bg-black/70 backdrop-blur-md px-2 py-1.5 left-1/2">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => sendReaction(emoji)}
                  aria-label={format(t.reactWith, { emoji })}
                  className="rounded-full px-2.5 py-2 text-xl hover:bg-white/20"
                >
                  {emoji}
                </button>
              ))}
              {/* + for every other emoji */}
              <EmojiPickerButton
                triggerVariant="plus"
                triggerClassName="rounded-full border border-white/30 p-2 text-white hover:bg-white/20"
                onSelect={sendReaction}
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => setReactionPickerOpen((v) => !v)}
            aria-label={t.react}
            className="flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
          >
            <Smile size={16} />
          </button>
          {/* Digital gifts: a gift to the host plays its effect for everyone watching (LiveGiftLayer). The picker is a
              Sheet opened inside the room's overlay layer, so it opens above the video and the room's controls. Never for the host themself. */}
          {giftHost && !isHost && phase === "active" && (
            <SendGiftButton
              iconOnly
              recipientId={giftHost.id}
              recipientName={giftHost.name}
              place={{ context: "LIVE", liveStreamId }}
              className="flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
            />
          )}
          {/* Challenges (Gift Universe Phase B): the host starts one and declares winners; viewers join. */}
          {challengesEnabled && phase === "active" && (
            <LiveChallengePanel
              liveStreamId={liveStreamId}
              signal={challengeSignal}
              className="flex h-9 w-9 items-center justify-center rounded-full hig-material-dark bg-black/60 backdrop-blur-md text-white"
            />
          )}
        </div>
      </div>
      {(giftsEnabled || challengesEnabled) && phase === "active" && (
        <LiveGiftLayer
          liveStreamId={liveStreamId}
          signal={giftSignal}
          challengeSignal={challengeSignal}
          gifts={giftsEnabled}
          challenges={challengesEnabled}
        />
      )}

      {!isHost && role === "VIEWER" && (myInvite || inviteAnswerError || inviteGone) && (
        <div
          className="fixed inset-x-0 z-[var(--z-viewer)] flex justify-center px-3"
          style={{ top: "calc(6.5rem + env(safe-area-inset-top))" }}
        >
          <div className="w-80 max-w-full">{renderInvitePrompt("dark")}</div>
        </div>
      )}

      {/* "Only the people I selected": some of the people picked in the Go live sheet couldn't be invited (the
          server said how many, never why). Host only, dismissible. */}
      {isHost && notInvitedShown > 0 && (
        <div
          className="fixed inset-x-0 z-[var(--z-viewer)] flex justify-center px-3"
          style={{ top: "calc(6.5rem + env(safe-area-inset-top))" }}
        >
          <div className="hig-material-dark flex w-80 max-w-full items-start justify-between gap-2 rounded-xl bg-black/80 p-3 text-white backdrop-blur-md">
            <p role="status" className="text-xs">
              {plural(locale, t.invite.someNotSent, notInvitedShown)}
            </p>
            <button
              type="button"
              onClick={() => setNotInvitedShown(0)}
              aria-label={t.dismiss}
              className="-m-1 shrink-0 p-2 opacity-80"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {canInvite && (
        <Sheet
          open={inviteSheetOpen}
          onClose={() => setInviteSheetOpen(false)}
          variant="bottom-sheet"
          responsive
          title={t.invite.sheetTitle}
        >
          <p className="mb-2 text-xs text-foreground-soft">{format(t.invite.sheetHint, { max: MAX_LIVE_STAGE })}</p>
          {selectedAudience && <p className="mb-2 text-xs text-foreground-soft">{t.invite.selectedAudienceHint}</p>}
          <LiveInvitePicker
            context={{ liveStreamId }}
            selected={invitePicks}
            onChange={setInvitePicks}
            max={LIVE_INVITE_MAX_PER_REQUEST}
          />
          {inviteError && (
            <p role="alert" className="mt-2 text-xs text-danger">
              {byCode(t.invite.errors, inviteError)}
            </p>
          )}
          {inviteOutcome && (
            <p role="status" className="mt-2 text-xs text-foreground-soft">
              {plural(locale, t.invite.sent, inviteOutcome.sent)}
              {inviteOutcome.notSent > 0 && <> · {plural(locale, t.invite.someNotSent, inviteOutcome.notSent)}</>}
            </p>
          )}
          <button
            type="button"
            disabled={invitePicks.length === 0 || sendingInvites}
            onClick={sendInvites}
            className="mt-3 min-h-11 w-full rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-accent-ink disabled:opacity-50"
          >
            {plural(locale, t.invite.send, Math.max(invitePicks.length, 1))}
          </button>
          {openInvites.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-foreground-soft">{t.invite.invitedTitle}</p>
              <ul className="mt-1.5 space-y-1">
                {openInvites.map((invite) => {
                  const name = invite.user.name ?? t.stage.someone;
                  return (
                    <li key={invite.user.id} className="flex items-center gap-2 text-sm">
                      <UserAvatar avatarUrl={invite.user.avatarUrl} name={invite.user.name} size={28} />
                      <bdi className="min-w-0 flex-1 truncate">{name}</bdi>
                      <button
                        type="button"
                        disabled={cancellingInviteId === invite.user.id}
                        onClick={() => cancelInvite(invite.user.id)}
                        aria-label={format(t.invite.cancelInvite, { name })}
                        title={format(t.invite.cancelInvite, { name })}
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-foreground-soft hover:border-danger hover:text-danger disabled:opacity-50"
                      >
                        <X size={16} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </Sheet>
      )}

      {!isHost && !pendingStageRole && declinedNotice && (
        <div
          className="fixed inset-x-0 z-[var(--z-viewer)] flex justify-center px-3"
          style={{ top: "calc(3.5rem + env(safe-area-inset-top))" }}
        >
          <div className="flex max-w-full items-center gap-2 rounded-full hig-material-dark bg-black/70 backdrop-blur-md px-3 py-1.5 text-xs text-white">
            <span className="min-w-0">{t.stage.declined}</span>
            <button
              type="button"
              onClick={() => setDeclinedNotice(false)}
              aria-label={t.dismiss}
              className="shrink-0 p-2 -m-1 text-white/80"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}
    </OverlayLayerProvider>
  );
}
