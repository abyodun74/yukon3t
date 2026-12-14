"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, UserPlus } from "lucide-react";
import { Sheet } from "@/components/sheet";
import {
  joinCircleVoiceRoom,
  leaveCircleVoiceRoom,
  getCircleVoiceParticipants,
  inviteToVoiceChannel,
  getVoiceChannelInviteCounts,
} from "@/app/actions/circle-voice";
import { CallFrame } from "@/components/call-frame";
import { useCallsText } from "@/components/calls-text";
import { webRtcSupport } from "@/lib/webrtc-support";
import { reportWebRtcUnavailable } from "@/lib/webrtc-support-report";
import { UserAvatar } from "@/components/user-link";
import { useRealtimeEvent } from "@/lib/realtime-client";
import { useGuestPreview } from "@/components/guest-preview";
import { REALTIME_CHANNELS } from "@/lib/realtime-channels";
import { useCirclesText } from "@/components/circles-text";
import { useUiText } from "@/components/ui-text";
import { CircleMembersLoadMore } from "@/components/circle-members-load-more";
import { useCircleMemberPages } from "@/components/use-circle-member-pages";
import { byCode, format, plural } from "@/lib/i18n/locales";
import type { CircleMemberPage } from "@/lib/circle-members";
import { sessionSwitch } from "@/lib/session-switch-instance";

type Participant = { id: string; name: string };
type ActiveRoom = { roomUrl: string; token: string };
type InviteCounts = { pending: number; accepted: number; declined: number };

/** Persistent, drop-in voice room for one voice Channel — no ringing, members join/leave freely. */
export function CircleVoiceRoom({
  channelId,
  canJoin,
  circleId,
  initialMemberPage,
}: {
  channelId: string;
  canJoin: boolean;
  circleId: string;
  /** The Circle's first page of members for the invite picker; "Load more" there fetches the rest. */
  initialMemberPage: CircleMemberPage;
}) {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [active, setActive] = useState<ActiveRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteCounts, setInviteCounts] = useState<InviteCounts>({ pending: 0, accepted: 0, declined: 0 });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());
  const { locale, t: circles } = useCirclesText();
  const { t: calls } = useCallsText();
  const t = circles.voice;
  const { t: ui } = useUiText();
  const memberPages = useCircleMemberPages(circleId, initialMemberPage);

  const channelIdRef = useRef(channelId);
  useEffect(() => {
    channelIdRef.current = channelId;
  });

  const refetch = useCallback(async () => {
    const forId = channelIdRef.current;
    const [{ participants: list }, counts] = await Promise.all([
      getCircleVoiceParticipants(forId),
      getVoiceChannelInviteCounts(forId),
    ]);
    // Ignore a response that arrives after the user has switched channels.
    if (channelIdRef.current === forId) {
      setParticipants(list);
      setInviteCounts(counts);
    }
  }, []);

  // Fires immediately on mount/channel-switch (a realtime subscription alone
  // only reports *new* signals, not current state) and again on every
  // "changed" broadcast from here on — join/leave/invite/invite-response all
  // publish onto this channel's own voice-channel:{id} topic (see
  // actions/circle-voice.ts). Ref indirection avoids a "setState
  // synchronously within an effect" lint false-positive, same pattern as
  // every other realtime migration in this app. Stops entirely once
  // active (joined) — same as the old poll's own !active gate, since
  // CallFrame's own Daily integration shows live participants directly
  // once you're actually in the room.
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  });
  useEffect(() => {
    if (!active) refetchRef.current();
  }, [channelId, active]);
  useRealtimeEvent(!active ? REALTIME_CHANNELS.voiceChannel(channelId) : null, "changed", refetch);

  // Members only: a guest preview session (src/lib/guest-preview.ts) gets the sign-up sheet instead.
  const guestPreview = useGuestPreview();

  async function join() {
    if (guestPreview.isGuest) {
      guestPreview.promptSignUp();
      return;
    }
    setError(null);
    // A device that can't run WebRTC (Lockdown Mode, src/lib/webrtc-support.ts) is told so before joining, instead
    // of being listed in a room it can't hear (and its room frame would have no Leave of its own to get out).
    if (!webRtcSupport().supported) {
      reportWebRtcUnavailable("prebuilt");
      setError(calls.direct.errors.unsupported);
      return;
    }
    const result = await joinCircleVoiceRoom(channelId);
    if (result.error || !result.roomUrl || !result.token) {
      setError(byCode(t.joinErrors, result.error));
      return;
    }
    setActive({ roomUrl: result.roomUrl, token: result.token });
  }

  function leave() {
    leaveCircleVoiceRoom(channelId);
    setActive(null);
  }

  // While joined, this voice room is an ongoing session (src/lib/session-switch.ts): a call answered meanwhile asks
  // "Do you want to end current session and answer?" first, and "End and answer" leaves the room through leave()
  // (presence removed; the room frame unmounts, and its tracked destroy is waited for before the call joins).
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  const joined = active !== null;
  useEffect(() => {
    if (!joined) return undefined;
    return sessionSwitch.register({ key: `voice:${channelId}`, kind: "voiceRoom", leave: () => leaveRef.current() });
  }, [joined, channelId]);

  async function invite(memberId: string) {
    setInviteError(null);
    const result = await inviteToVoiceChannel(channelId, memberId);
    if (result.error) {
      setInviteError(byCode(t.inviteErrors, result.error));
      return;
    }
    setInvitedIds((prev) => new Set(prev).add(memberId));
    setInviteCounts(await getVoiceChannelInviteCounts(channelId));
  }

  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <Mic size={16} className="shrink-0 text-foreground-soft" />
          {participants.length === 0 ? (
            <span className="text-foreground-soft">{t.empty}</span>
          ) : (
            <span className="min-w-0 break-words">
              {plural(locale, t.talking, participants.length)}{" "}
              <span dir="auto" className="text-foreground-soft">
                {participants.map((p) => p.name).join(ui.listSeparator)}
              </span>
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canJoin && (
            <button
              type="button"
              onClick={() => setPickerOpen(true)}
              aria-label={t.inviteLabel}
              className="rounded-lg border border-line p-1.5 text-foreground-soft hover:border-accent hover:text-accent"
            >
              <UserPlus size={16} />
            </button>
          )}
          {canJoin && (
            <button
              type="button"
              onClick={join}
              className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink"
            >
              {t.join}
            </button>
          )}
        </div>
      </div>

      <p className="mt-2 text-xs text-foreground-soft">
        {format(t.counts, inviteCounts)}
      </p>

      {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}

      <Sheet open={pickerOpen} onClose={() => setPickerOpen(false)} title={t.inviteTitle}>
        {inviteError && <p role="alert" className="text-xs text-danger">{inviteError}</p>}
        <ul className="mt-3 max-h-80 space-y-2 overflow-y-auto">
          {memberPages.members.map(({ user: m }) => (
            <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <UserAvatar avatarUrl={m.avatarUrl} name={m.name} size={24} />
                <span dir="auto" className="min-w-0 truncate">{m.name ?? t.unknown}</span>
              </span>
              <button
                type="button"
                disabled={invitedIds.has(m.id)}
                onClick={() => invite(m.id)}
                className="shrink-0 rounded-md border border-line px-2 py-1 text-xs font-medium hover:border-accent disabled:opacity-50"
              >
                {invitedIds.has(m.id) ? t.invited : t.invite}
              </button>
            </li>
          ))}
          {memberPages.members.length === 0 && <li className="text-sm text-foreground-soft">{t.noMembers}</li>}
        </ul>
        <CircleMembersLoadMore
          compact
          hasMore={memberPages.hasMore}
          loading={memberPages.loading}
          failed={memberPages.failed}
          onLoadMore={memberPages.loadMore}
        />
      </Sheet>

      {active && <CallFrame roomUrl={active.roomUrl} token={active.token} type="AUDIO" onLeave={leave} />}
    </div>
  );
}
