import type { callsEn } from "@/lib/i18n/en/calls";
import { format } from "@/lib/i18n/locales";
import type { SessionSwitchState } from "@/lib/session-switch";

type Calls = Pick<typeof callsEn, "switchPrompt">;

/** The prompt's wording for a state: what is arriving, the question (or the notice), and the host's extra line. */
export function switchPromptText(state: SessionSwitchState, calls: Calls) {
  const t = calls.switchPrompt;
  if (state.phase === "notice") {
    const title =
      state.notice === "leaveFailed" && state.kind === "liveInvite" ? t.notices.leaveFailedInvite : t.notices[state.notice];
    return { context: null, title, warning: null };
  }
  if (state.phase === "idle") return { context: null, title: t.question, warning: null };
  const { arrival } = state;
  const context =
    arrival.kind === "liveInvite"
      ? arrival.name
        ? format(t.liveInviteFrom, { name: arrival.name })
        : t.liveInviteUnnamed
      : arrival.name
        ? format(arrival.video ? t.videoCallFrom : t.callFrom, { name: arrival.name })
        : t.callUnnamed;
  return { context, title: t.question, warning: state.endsForOthers ? t.hostWarning : null };
}
