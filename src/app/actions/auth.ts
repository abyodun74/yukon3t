"use server";

import { auth, signOut } from "@/lib/auth";
import { clearHiddenUnlockCookie } from "@/lib/hidden-chats";
import { revokeBackgroundTokens } from "@/lib/background-bearer";

export async function signOutAction() {
  // Ends the native background uploader's tokens too (background-bearer.ts); best effort, never blocks sign-out.
  try {
    const session = await auth();
    if (session?.user?.id) await revokeBackgroundTokens(session.user.id);
  } catch {
    // Not signed in, or the check failed: signing out still goes ahead.
  }
  await clearHiddenUnlockCookie();
  await signOut({ redirectTo: "/" });
}
