// The user's own leave of the session CallSessionProvider is showing, as something that can be awaited: what
// "End and answer" (src/lib/session-switch.ts) runs before answering an arriving call. Pure, tested.
//
// It is the same path as that session's own Leave / Hang up button (CallSessionContext.hangUp):
// - a 1:1 / group call (renderer "direct") is ended directly: its onLeave (endCallDurably: the server row and the
//   other side) and endSession, at once;
// - everything else (live stream, Collab) calls Daily's leave(), whose "left-meeting" makes GlobalCallFrame run the
//   session's onLeave (leaveLiveStream / endLiveStream / leaveCollabSession) and endSession.
// Added for the switch: if no "left-meeting" ends the session within CALL_SESSION_LEAVE_WAIT_MS (no call object yet,
// a leave() that hangs, an internal reconnect swallowing the event), the same onLeave + endSession run directly.
// `finish` runs a session's onLeave at most once whichever of the two gets there (CallSessionProvider.finishSession).

export const CALL_SESSION_LEAVE_WAIT_MS = 6_000;
const POLL_MS = 50;

export async function leaveCallSession({
  key,
  renderer,
  dailyCall,
  isCurrent,
  finish,
  wait,
  waitMs = CALL_SESSION_LEAVE_WAIT_MS,
}: {
  key: string;
  renderer: "prebuilt" | "custom" | "direct" | undefined;
  dailyCall: { leave: () => unknown } | null;
  /** Whether the session with `key` is still the one being shown. */
  isCurrent: () => boolean;
  /** Runs that session's onLeave (once) and ends it. */
  finish: (key: string) => void;
  wait: (ms: number) => Promise<void>;
  waitMs?: number;
}): Promise<void> {
  if (!isCurrent()) return;
  if (renderer === "direct" || !dailyCall) {
    finish(key);
    return;
  }
  try {
    void Promise.resolve(dailyCall.leave()).catch(() => {});
  } catch {
    // Falls through to the direct finish below.
  }
  for (let waited = 0; waited < waitMs; waited += POLL_MS) {
    if (!isCurrent()) return;
    await wait(POLL_MS);
  }
  if (isCurrent()) finish(key);
}
