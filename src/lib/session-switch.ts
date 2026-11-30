import { CALL_STATUS_CHECK_TIMEOUT_MS, settledWithin } from "@/lib/call-resilience";

// "Do you want to end current session and answer?" (owner decision 2026-11-29).
//
// A call or live session that ARRIVES while another one is going (an incoming call answered from the in-app ring
// card, CallKit, the Android call notification or its deep link; a group-call invite; a live stage invite accepted)
// never replaces the current session silently any more. Every arrival asks `arrive()` first: with nothing else going
// it proceeds at once, exactly as before; otherwise ONE prompt asks whether to end the current session and answer.
//
// - Keep current (also: Escape, back, the backdrop, the arrival's own safety timeout): the current session is not
//   touched at all, and the arrival's own `keep` runs (an incoming call is declined like Decline; a non-ringing
//   invitation is just dismissed).
// - End and answer: the arrival is checked first (a call that already stopped ringing is not worth ending anything
//   for), every ongoing session is left through its own `leave` (the same path as that session's own Leave / Hang
//   up), each bounded; only once none is registered any more and Daily's tracked destroys have finished is the
//   arrival's `join` run. Never two joined at once: if a session is still registered after the bounded wait, nothing
//   is joined and the arrival is kept (declined) with a notice.
// - A second arrival while the prompt is open replaces it (the first one is kept: declined / dismissed); one that
//   comes while the switch is already under way is kept at once. The same arrival again (a double tap, CallKit's live
//   event plus its queue) is ignored.
// - The arrival going away while the prompt is open (`arrivalGone`: the caller cancelled, the ring timed out) closes
//   the prompt and keeps the current session. If the current session ends by itself while the prompt is open, there
//   is nothing left to ask: the arrival goes ahead. "Ended by itself" is only believed once nothing has been
//   registered for `SESSION_ENDED_CONFIRM_MS`: a handover (the user's own outgoing ring becoming the connected call)
//   unregisters one session a moment before the next registers, and that is not an end. Right before joining,
//   ongoing sessions are checked once more; one that has appeared since is never silently replaced (the question is
//   asked again, or, after "End and answer", it is left like the others).
//
// Pure (timers and the Daily teardown wait are injected); the one app-wide instance is `sessionSwitch` in
// session-switch-instance.ts, and its prompt is SessionSwitchPrompt (root layout).
// Ongoing sessions register themselves here: CallSessionProvider (1:1 / group calls, live streams, Collab),
// CircleVoiceRoom, and CallButton while its own outgoing call rings.

export type OngoingSessionKind =
  | "call"
  | "outgoingCall"
  | "liveHost"
  | "liveViewer"
  | "collab"
  | "voiceRoom";

export type OngoingSession = {
  /** The session's identity, in the arrivals' key space: `call:<id>`, `live:<id>`, `collab:<id>`, `voice:<id>`, `outgoing:<id>`. */
  key: string;
  kind: OngoingSessionKind;
  /** The user's own leave / hang-up for this session. May resolve before the session has unregistered. */
  leave: () => void | Promise<void>;
};

export type ArrivalKind = "call" | "liveInvite";

export type Arrival = {
  /** Same key space as OngoingSession.key: a session with this key is the arrival itself, never left for it. */
  key: string;
  kind: ArrivalKind;
  /** Who is calling / inviting, as already worded for display (null: not known). */
  name: string | null;
  video?: boolean;
  /** Whether the arrival can still be answered: true, false (known gone) or null (not known). Bounded by the caller. */
  stillAnswerable?: () => Promise<boolean | null>;
  /** Keep current: decline the call / dismiss the invitation. Never touches the current session. */
  keep: () => void | Promise<void>;
  /** Answer / join it. Runs only once every other session is gone. */
  join: () => void | Promise<void>;
  /** Kept automatically after this long with the prompt still open (a ring that can't last that long). */
  expiresInMs?: number;
};

export type ArrivalView = { key: string; kind: ArrivalKind; name: string | null; video: boolean };

export type SwitchNotice = "arrivalEndedKept" | "arrivalEnded" | "leaveFailed";

export type SessionSwitchState =
  | { phase: "idle" }
  | { phase: "asking"; arrival: ArrivalView; endsForOthers: boolean }
  | { phase: "leaving"; arrival: ArrivalView; endsForOthers: boolean }
  | { phase: "notice"; notice: SwitchNotice; kind: ArrivalKind };

export type ArriveVerdict = "proceed" | "prompt" | "ignored" | "kept";

/** Each session's own leave, at most this long. A leave that takes longer is left running; the wait below decides. */
export const SESSION_LEAVE_TIMEOUT_MS = 8_000;
/** After the leaves, how long every session gets to unregister (React commit, Daily's left-meeting) before giving up. */
export const SESSION_UNREGISTER_WAIT_MS = 4_000;
/** A ring can't outlast this (server timeout 60s plus the minute cron, plus a margin): the prompt then keeps. */
export const CALL_PROMPT_TIMEOUT_MS = 150_000;
/** No session registered for this long while the question is open = the current session really ended by itself. */
export const SESSION_ENDED_CONFIRM_MS = 300;

const POLL_MS = 50;

type Deps = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** Resolves once Daily's tracked destroys are done (bounded by itself). */
  waitForDailyTeardown: () => Promise<void>;
};

function viewOf(arrival: Arrival): ArrivalView {
  return { key: arrival.key, kind: arrival.kind, name: arrival.name, video: Boolean(arrival.video) };
}

/** Whether leaving these sessions ends something for other people (the user is hosting a live stream). */
export function endsForOthers(sessions: readonly OngoingSession[]): boolean {
  return sessions.some((s) => s.kind === "liveHost");
}

export function createSessionSwitch(deps: Deps) {
  const sessions = new Set<OngoingSession>();
  const listeners = new Set<() => void>();
  let state: SessionSwitchState = { phase: "idle" };
  let pending: Arrival | null = null;
  let pendingGone = false;
  let expiryTimer: unknown = null;
  /** The pending arrival's expiry came while it was being switched to after an end-by-itself (see switchTo). */
  let pendingExpired = false;
  /** Confirms an apparent end-by-itself after SESSION_ENDED_CONFIRM_MS (onSessionsChanged). */
  let endedCheckTimer: unknown = null;

  function emit() {
    for (const listener of [...listeners]) listener();
  }

  function setState(next: SessionSwitchState) {
    state = next;
    emit();
  }

  function others(exceptKey: string | null): OngoingSession[] {
    return [...sessions].filter((s) => s.key !== exceptKey);
  }

  function clearExpiry() {
    if (expiryTimer !== null) deps.clearTimeout(expiryTimer);
    expiryTimer = null;
  }

  function clearEndedCheck() {
    if (endedCheckTimer !== null) deps.clearTimeout(endedCheckTimer);
    endedCheckTimer = null;
  }

  /** Every timer of an open question: on keep, replace, gone, timeout and the start of a switch. */
  function clearPromptTimers() {
    clearExpiry();
    clearEndedCheck();
  }

  function runQuietly(fn: () => void | Promise<void>) {
    try {
      void Promise.resolve(fn()).catch(() => {});
    } catch {
      // A failing keep/join must never wedge the prompt.
    }
  }

  function wait(ms: number) {
    return new Promise<void>((resolve) => deps.setTimeout(resolve, ms));
  }

  async function waitUntil(done: () => boolean, ms: number): Promise<boolean> {
    for (let waited = 0; ; waited += POLL_MS) {
      if (done()) return true;
      if (waited >= ms) return false;
      await wait(POLL_MS);
    }
  }

  async function checkAnswerable(arrival: Arrival): Promise<boolean | null> {
    if (!arrival.stillAnswerable) return null;
    try {
      const answer = await settledWithin(arrival.stillAnswerable(), CALL_STATUS_CHECK_TIMEOUT_MS);
      return answer === undefined ? null : answer;
    } catch {
      return null;
    }
  }

  function openPrompt(arrival: Arrival) {
    clearPromptTimers();
    pending = arrival;
    pendingGone = false;
    pendingExpired = false;
    setState({ phase: "asking", arrival: viewOf(arrival), endsForOthers: endsForOthers(others(arrival.key)) });
    if (arrival.expiresInMs) {
      expiryTimer = deps.setTimeout(() => {
        expiryTimer = null;
        if (pending !== arrival) return;
        if (state.phase === "asking") keepCurrent();
        // Being switched to after an end-by-itself: if that turns out to be a handover, the question is not reopened.
        else if (state.phase === "leaving") pendingExpired = true;
      }, arrival.expiresInMs);
    }
  }

  /** Each ongoing session's own leave, bounded, then a bounded wait for them to unregister. */
  async function leaveOthers(arrival: Arrival) {
    // Twice at most: a session can change identity while being left (an outgoing ring connecting into a call then).
    for (let round = 0; round < 2 && others(arrival.key).length > 0; round += 1) {
      for (const session of others(arrival.key)) {
        try {
          await settledWithin(Promise.resolve().then(session.leave), SESSION_LEAVE_TIMEOUT_MS);
        } catch {
          // Judged by whether it unregisters, below.
        }
      }
      await waitUntil(() => others(arrival.key).length === 0, SESSION_UNREGISTER_WAIT_MS);
    }
  }

  /**
   * After an end-by-itself, a session is going again (a handover that took longer than the confirm delay): the user
   * never chose to end it, so the question is asked again, unless the arrival went away or expired meanwhile.
   */
  function reopenQuestion(arrival: Arrival) {
    if (pending !== arrival) return;
    if (pendingGone) {
      finish(arrival, { phase: "idle" });
      return;
    }
    if (pendingExpired) {
      finish(arrival, { phase: "idle" });
      runQuietly(arrival.keep);
      return;
    }
    // The expiry timer kept running through the switch (see switchTo), so it still ends the question in time.
    setState({ phase: "asking", arrival: viewOf(arrival), endsForOthers: endsForOthers(others(arrival.key)) });
  }

  /** Every session left, then the arrival joined. `leaveFirst` false: the current session already ended by itself. */
  async function switchTo(arrival: Arrival, leaveFirst: boolean) {
    // After an end-by-itself the question may come back (reopenQuestion), so its expiry keeps running.
    if (leaveFirst) clearPromptTimers();
    else clearEndedCheck();
    setState({ phase: "leaving", arrival: viewOf(arrival), endsForOthers: endsForOthers(others(arrival.key)) });
    // 1. Not worth ending anything for a call that has stopped ringing.
    const before = await checkAnswerable(arrival);
    if (pendingGone || before === false) {
      finish(arrival, { phase: "notice", notice: "arrivalEndedKept", kind: arrival.kind });
      return;
    }
    for (let pass = 0; ; pass += 1) {
      // 2. Leave everything else, each through its own leave, bounded.
      if (leaveFirst) await leaveOthers(arrival);
      // 3. Never two joined at once.
      if (others(arrival.key).length > 0) {
        if (!leaveFirst) {
          reopenQuestion(arrival);
          return;
        }
        runQuietly(arrival.keep);
        finish(arrival, { phase: "notice", notice: "leaveFailed", kind: arrival.kind });
        return;
      }
      // 4. Daily's one instance slot: wait for the left session's destroy (bounded inside).
      try {
        await deps.waitForDailyTeardown();
      } catch {
        // Bounded and never meant to throw; the new call's own cold start waits again.
      }
      // 5. Checked again right before joining: a session that appeared meanwhile is never silently replaced.
      const appeared = others(arrival.key).length > 0;
      if (appeared && !leaveFirst) {
        reopenQuestion(arrival);
        return;
      }
      if (pendingGone) {
        finish(arrival, { phase: "notice", notice: "arrivalEnded", kind: arrival.kind });
        return;
      }
      if (!appeared) break;
      // "End and answer" was chosen: what appeared is left like the rest, once more at most.
      if (pass >= 1) {
        runQuietly(arrival.keep);
        finish(arrival, { phase: "notice", notice: "leaveFailed", kind: arrival.kind });
        return;
      }
    }
    finish(arrival, { phase: "idle" });
    runQuietly(arrival.join);
  }

  function finish(arrival: Arrival, next: SessionSwitchState) {
    if (pending === arrival) {
      clearPromptTimers();
      pending = null;
      pendingGone = false;
      pendingExpired = false;
    }
    setState(next);
  }

  function keepCurrent() {
    if (state.phase !== "asking" || !pending) return;
    const arrival = pending;
    clearPromptTimers();
    pending = null;
    setState({ phase: "idle" });
    runQuietly(arrival.keep);
  }

  function onSessionsChanged() {
    if (state.phase !== "asking" || !pending) return;
    const arrival = pending;
    if (others(arrival.key).length === 0) {
      // Nothing registered: the current session may have ended by itself (nothing left to end, so answer), or this is
      // a handover between two registrations. Believed only if it is still so after a moment.
      if (endedCheckTimer === null) {
        endedCheckTimer = deps.setTimeout(() => {
          endedCheckTimer = null;
          if (state.phase === "asking" && pending === arrival && others(arrival.key).length === 0) {
            void switchTo(arrival, false);
          }
        }, SESSION_ENDED_CONFIRM_MS);
      }
      return;
    }
    clearEndedCheck();
    setState({ ...state, endsForOthers: endsForOthers(others(state.arrival.key)) });
  }

  return {
    /** Registers an ongoing session; the returned function unregisters exactly this registration. */
    register(session: OngoingSession): () => void {
      const entry = { ...session };
      sessions.add(entry);
      onSessionsChanged();
      emit();
      return () => {
        if (!sessions.delete(entry)) return;
        onSessionsChanged();
        emit();
      };
    },

    /** Ongoing sessions, optionally without the one with `exceptKey`. */
    sessions(exceptKey: string | null = null): OngoingSession[] {
      return others(exceptKey);
    },

    hasOngoingSession(exceptKey: string | null = null): boolean {
      return others(exceptKey).length > 0;
    },

    /**
     * An arrival asks before answering / joining. "proceed": nothing else is going, go ahead now (join is not
     * called). "prompt": the question is open, join or keep will run later. "ignored": this same arrival is already
     * being asked about or switched to. "kept": a switch is already under way, so this one was kept (declined).
     */
    arrive(arrival: Arrival): ArriveVerdict {
      if (state.phase === "asking" || state.phase === "leaving") {
        if (state.arrival.key === arrival.key) return "ignored";
        if (state.phase === "leaving") {
          runQuietly(arrival.keep);
          return "kept";
        }
        const previous = pending;
        if (others(arrival.key).length === 0) {
          // Only the arrival's own session is going: no question for it. The old question is answered "keep".
          clearPromptTimers();
          pending = null;
          setState({ phase: "idle" });
          if (previous) runQuietly(previous.keep);
          return "proceed";
        }
        openPrompt(arrival);
        if (previous) runQuietly(previous.keep);
        return "prompt";
      }
      if (others(arrival.key).length === 0) {
        if (state.phase === "notice") setState({ phase: "idle" });
        return "proceed";
      }
      openPrompt(arrival);
      return "prompt";
    },

    /** "Keep current session", Escape, back, the backdrop. */
    keepCurrent,

    /** "End and answer". Safe to call more than once: only the first, while asking, does anything. */
    endAndAnswer(): Promise<void> {
      if (state.phase !== "asking" || !pending) return Promise.resolve();
      return switchTo(pending, true);
    },

    /** The arrival can't be answered any more (caller cancelled, ring timed out, invite gone). */
    arrivalGone(key: string) {
      if (!pending || pending.key !== key) return;
      if (state.phase === "asking") {
        clearPromptTimers();
        pending = null;
        setState({ phase: "idle" });
        return;
      }
      if (state.phase === "leaving") pendingGone = true;
    },

    /** The key of the arrival being asked about or switched to, if any. */
    pendingKey(): string | null {
      return state.phase === "asking" || state.phase === "leaving" ? state.arrival.key : null;
    },

    /** Whether ongoing sessions are being left for an arrival of this kind right now. */
    isLeavingFor(kind: ArrivalKind): boolean {
      return state.phase === "leaving" && state.arrival.kind === kind;
    },

    dismissNotice() {
      if (state.phase === "notice") setState({ phase: "idle" });
    },

    getState(): SessionSwitchState {
      return state;
    },

    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export type SessionSwitch = ReturnType<typeof createSessionSwitch>;
