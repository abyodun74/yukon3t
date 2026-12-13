// The marker that separates a real, explicit sign-out from a merely lost or expired cookie, for the native background
// uploader. A queued post handed to native keeps its OWN short-lived bearer token (it does not need the cookie), so a
// missing session alone must not cancel it; only a sign-out the person asked for (Nav / the update screen's Sign out,
// via sign-out-client.ts) does. A real sign-out is also revoked server-side (background-bearer.ts), so jobs that were
// left running after a lost cookie stop being accepted the moment the account signs out anywhere.
// Pure of the browser except through the injected storage, so it is unit-tested.

export const EXPLICIT_SIGNOUT_KEY = "yk-explicit-signout";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStore(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Records that this member signed out on purpose. */
export function markExplicitSignOut(userId: string | null | undefined, store: Store | null = defaultStore()): void {
  if (!userId) return;
  try {
    store?.setItem(EXPLICIT_SIGNOUT_KEY, userId);
  } catch {
    // the sign-out itself still goes ahead
  }
}

export function readExplicitSignOut(store: Store | null = defaultStore()): string | null {
  try {
    return store?.getItem(EXPLICIT_SIGNOUT_KEY) || null;
  } catch {
    return null;
  }
}

export function clearExplicitSignOut(store: Store | null = defaultStore()): void {
  try {
    store?.removeItem(EXPLICIT_SIGNOUT_KEY);
  } catch {
    // ignored
  }
}

/** What to do about native jobs when the app is up with NO member: only an explicit sign-out cancels (returns that user's id). */
export function userToCancelWhenNoMember(store: Store | null = defaultStore()): string | null {
  return readExplicitSignOut(store);
}

/** What to do when `userId` is signed in: the previously recorded member (explicit sign-out or a different last member) to cancel, or null. */
export function userToCancelOnStart(userId: string, lastUser: string | null, store: Store | null = defaultStore()): string | null {
  const signedOut = readExplicitSignOut(store);
  if (signedOut) return signedOut;
  return lastUser && lastUser !== userId ? lastUser : null;
}
