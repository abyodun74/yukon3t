/**
 * One outgoing 1:1 call at a time per page, for every CallButton on it (voice and video, every connection row, the
 * profile and the DM header). A second tap used to start a second startCall while the first one's prewarm (the
 * caller's live microphone and camera, joined to the room) was already up; the second came back `already_calling`
 * and the first prewarm was left joined with no call UI (see call-button.tsx).
 *
 * `tryBeginCallStart()` is synchronous, so a double tap is refused in the same tick, before anything awaits. The
 * holder keeps the lock from the tap until its call is over or connected (the ringing sheet included), and releases
 * it on every exit: a result, a throw, a startCall timeout and unmount. A lease is the last backstop, so a bug can
 * never leave every call button disabled for longer than CALL_START_LOCK_LEASE_MS.
 */

/** Backstop only: the longest a holder that never released can keep the call buttons disabled. */
export const CALL_START_LOCK_LEASE_MS = 3 * 60_000;

type Holder = { token: number; timer: ReturnType<typeof setTimeout> };

let holder: Holder | null = null;
let nextToken = 1;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A listener throwing must never keep the lock state from reaching the others.
    }
  }
}

/**
 * Takes the page-wide call-start lock, or returns null when a call is already starting or ringing. The returned
 * release is idempotent and only ever releases the lock it took (never a later holder's).
 */
export function tryBeginCallStart(): (() => void) | null {
  if (holder) return null;
  const token = nextToken++;
  const release = () => {
    if (holder?.token !== token) return;
    clearTimeout(holder.timer);
    holder = null;
    emit();
  };
  holder = { token, timer: setTimeout(release, CALL_START_LOCK_LEASE_MS) };
  emit();
  return release;
}

/**
 * How long CallButton waits for startCall before giving up on it. A Server Action has no timeout of its own; one
 * that resolves after this (or after the button unmounted) has its call ended, and is never prewarmed or rung.
 */
export const CALL_START_TIMEOUT_MS = 25_000;

export type CallStartOutcome<R> =
  | { kind: "result"; result: R }
  /** The attempt was abandoned (the button unmounted) before startCall answered; any call it made is being ended. */
  | { kind: "abandoned" }
  | { kind: "timeout" }
  | { kind: "threw" };

/**
 * Runs one startCall. A call placed by an attempt nobody is waiting for any more (abandoned, or past the timeout)
 * goes to `endAbandoned` as soon as its id is known, so the callee stops ringing and no prewarm is ever started for
 * it. Never rejects.
 */
export function runCallStart<R extends { callId?: string | null }>(
  start: () => Promise<R>,
  {
    timeoutMs = CALL_START_TIMEOUT_MS,
    isAbandoned,
    endAbandoned,
  }: { timeoutMs?: number; isAbandoned: () => boolean; endAbandoned: (callId: string) => void },
): Promise<CallStartOutcome<R>> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ kind: "timeout" });
    }, timeoutMs);
    let pending: Promise<R>;
    try {
      pending = start();
    } catch {
      clearTimeout(timer);
      settled = true;
      resolve({ kind: "threw" });
      return;
    }
    pending.then(
      (result) => {
        clearTimeout(timer);
        const unwanted = settled || isAbandoned();
        if (unwanted) {
          if (result?.callId) endAbandoned(result.callId);
          if (!settled) {
            settled = true;
            resolve({ kind: "abandoned" });
          }
          return;
        }
        settled = true;
        resolve({ kind: "result", result });
      },
      () => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolve(isAbandoned() ? { kind: "abandoned" } : { kind: "threw" });
      },
    );
  });
}

export function isCallStartLocked(): boolean {
  return holder !== null;
}

export function subscribeCallStartLock(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
