import { redirect } from "next/navigation";
import { requireViewer, AuthError } from "@/lib/auth-guards";
import { isProfileComplete } from "@/lib/profile-complete";
import { withReturnPath } from "@/lib/return-path";
import { currentRequestReturnPath } from "@/lib/return-path-server";

/**
 * For server components/pages: redirects to /sign-in when not authenticated.
 * Delegates to requireViewer() so page loads and server actions enforce the
 * exact same status/session-revocation check from a single place. A guest
 * preview session (src/lib/guest-preview.ts) gets through: pages only read,
 * and a page that is members-only renders GuestGatedScreen when
 * `user.isGuestPreview`. Every write it offers is refused server-side
 * (requireUser).
 *
 * The page's own path rides along as `?next=` (src/lib/return-path.ts: only a safe in-app path, never `/home` or the
 * sign-in flow), so signing in or signing up from there comes back to it.
 */
export async function getSessionUserOrRedirect() {
  try {
    return await requireViewer();
  } catch (error) {
    if (error instanceof AuthError) {
      redirect(withReturnPath("/sign-in", await currentRequestReturnPath()));
    }
    throw error;
  }
}

/**
 * Like getSessionUserOrRedirect, but also forces onboarding completion first. An incomplete profile goes to
 * /onboarding with this page as `?next=`, so finishing the profile comes back here (completeOnboarding). Opened on
 * Home (the default landing after sign-in) there is no `next`, and the default landing rules apply
 * (src/lib/post-onboarding-landing.ts).
 */
export async function getOnboardedUserOrRedirect() {
  const user = await getSessionUserOrRedirect();
  if (!isProfileComplete(user)) {
    redirect(withReturnPath("/onboarding", await currentRequestReturnPath()));
  }
  return user;
}

export { isProfileComplete };
