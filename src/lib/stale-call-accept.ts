/**
 * An Accept carried across a stale-build reload (stale-build-client.ts
 * recoverStaleForCall). A page left behind by a deploy can't send
 * respondToCall at all (Next answers the old Server Action id with
 * UnrecognizedActionError, every retry too), so instead of retrying into the
 * 60s ring timeout the page reloads onto the new build and the new page
 * answers the call the user already accepted.
 *
 * Only ever written from IncomingCallListener's acceptCall (or declineCall,
 * below), i.e. after the user accepted (in-app Accept, CallKit's Accept, the
 * Android notification's Accept, "End and answer") or declined. After the reload it is honoured only when it is
 * the same signed-in user, read within CALL_ACCEPT_INTENT_TTL_MS of the
 * Accept, and the server still reports that same call ringing for this user;
 * it is removed the moment it is read, so it is used once. Nothing else is
 * ever auto-accepted because of it.
 *
 * A Decline is carried the same way (`action: "decline"`): the stale page couldn't send it either, and without it
 * the reloaded page would show the ring the user had just declined. The new page sends that decline (the server only
 * acts on a call still RINGING for this user) instead of showing the ring again.
 */

export const CALL_ACCEPT_INTENT_KEY = "yukon3t:call-accept-intent";
/** Well inside the ring's own 60s: a reload takes a few seconds. */
export const CALL_ACCEPT_INTENT_TTL_MS = 30_000;

export type CarriedCallAction = "accept" | "decline";
export type CallAcceptIntent = { v: 1; userId: string; callId: string; at: number; action: CarriedCallAction };

export function encodeCallAcceptIntent(
  userId: string,
  callId: string,
  now: number,
  action: CarriedCallAction = "accept",
): string {
  const intent: CallAcceptIntent = { v: 1, userId, callId, at: now, action };
  return JSON.stringify(intent);
}

export function parseCallAcceptIntent(raw: string | null): CallAcceptIntent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<CallAcceptIntent>;
    if (value.v !== 1 || typeof value.userId !== "string" || typeof value.callId !== "string") return null;
    if (typeof value.at !== "number" || value.userId === "" || value.callId === "") return null;
    if (value.action !== "accept" && value.action !== "decline") return null;
    return { v: 1, userId: value.userId, callId: value.callId, at: value.at, action: value.action };
  } catch {
    return null;
  }
}

/** The intent if this user may still act on it now, else null. */
export function usableCallAcceptIntent(
  intent: CallAcceptIntent | null,
  { userId, now }: { userId: string; now: number },
): CallAcceptIntent | null {
  if (!intent || intent.userId !== userId) return null;
  const age = now - intent.at;
  return age >= 0 && age <= CALL_ACCEPT_INTENT_TTL_MS ? intent : null;
}

/** Stores the Accept for the reload about to happen. False when it couldn't be stored. */
export function saveCallAcceptIntent(userId: string, callId: string, action: CarriedCallAction = "accept"): boolean {
  try {
    sessionStorage.setItem(CALL_ACCEPT_INTENT_KEY, encodeCallAcceptIntent(userId, callId, Date.now(), action));
    return true;
  } catch {
    return false;
  }
}

export function clearCallAcceptIntent(): void {
  try {
    sessionStorage.removeItem(CALL_ACCEPT_INTENT_KEY);
  } catch {
    // Nothing stored, or nothing that can be.
  }
}

/** Reads and removes the intent (used once), returning it only if this user may still act on it. */
export function takeCallAcceptIntent(userId: string): CallAcceptIntent | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(CALL_ACCEPT_INTENT_KEY);
  } catch {
    return null;
  }
  clearCallAcceptIntent();
  return usableCallAcceptIntent(parseCallAcceptIntent(raw), { userId, now: Date.now() });
}
