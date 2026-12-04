// Where an account lands once it finishes its profile (completeOnboarding, src/app/actions/profile.ts). Pure and
// client-safe; tested in post-onboarding-landing.test.ts.
//
// Owner decision (2026-12-03): every NEW account lands on Muse (/muse) after completing its profile. Accounts created
// before NEW_ACCOUNT_MUSE_LANDING_FROM keep the old landing (Home). The journey: sign up -> verify -> sign in (lands on
// the return path, else /home) -> the page guard (getOnboardedUserOrRedirect) sends an incomplete profile to
// /onboarding?next=<that page> -> completeOnboarding -> this landing. The return path rules are src/lib/return-path.ts.

import { isAccountVerified } from "@/lib/account-verification";
import { safeReturnPath } from "@/lib/return-path";

/**
 * The release moment of "new accounts land on Muse". An account whose User.createdAt is on or after this instant is a
 * new account for this rule; one created before it is not, so an existing member who still has an incomplete profile
 * finishes onboarding exactly as before. Fixed, not "now minus N days", so the answer for a given account never
 * changes over time. Owner-set release moment (2026-12-05 00:00 UTC): an account created even 1ms before it keeps the
 * Home landing, whenever it finishes onboarding.
 */
export const NEW_ACCOUNT_MUSE_LANDING_FROM = new Date("2026-12-05T00:00:00.000Z");

/**
 * Where a new account lands: Muse, with the `onboarded=1` marker that lets PushPermissionPrompt offer "Turn on
 * notifications?" on this one arrival (src/lib/push-permission.ts, shouldOfferPushPrompt `museArrival`).
 */
export const NEW_ACCOUNT_LANDING = "/muse?onboarded=1";
/** Where any other account lands after onboarding: Home, with the marker PushPermissionPrompt strips. */
export const DEFAULT_ONBOARDED_LANDING = "/home?onboarded=1";

type LandingUser = {
  createdAt?: Date | null;
  onboardedAt?: Date | null;
  emailVerified?: Date | null;
  phoneVerifiedAt?: Date | null;
};

/**
 * Whether this completion of onboarding is a NEW account's first one: created on or after
 * NEW_ACCOUNT_MUSE_LANDING_FROM and never onboarded before (User.onboardedAt is stamped once, on the first
 * completion, and was backfilled for every profile that was already complete). Anything missing or not a valid date
 * counts as "not new", so the old behaviour is the fallback.
 */
export function isNewAccountForMuseLanding(user: LandingUser): boolean {
  if (user.onboardedAt != null) return false;
  const createdAt = user.createdAt;
  if (!(createdAt instanceof Date) || Number.isNaN(createdAt.getTime())) return false;
  return createdAt.getTime() >= NEW_ACCOUNT_MUSE_LANDING_FROM.getTime();
}

/**
 * A return path someone carried into onboarding (`next`): safeReturnPath (src/lib/return-path.ts), the one validator
 * for every hop of the journey. Null for anything unsafe, so following it can never be an open redirect.
 */
export function safeOnboardingNext(raw: unknown): string | null {
  return safeReturnPath(raw);
}

/**
 * Where completeOnboarding sends the account. In order:
 * 1. a safe `next` the user carried in (an explicit destination they chose before onboarding wins over any default);
 * 2. a new, verified account -> /muse;
 * 3. everyone else -> Home (?onboarded=1), today's landing.
 * A new account that isn't verified (only possible for a Google/Apple sign-up whose provider didn't vouch for the
 * email) goes Home: Muse refuses an unverified viewer (getMuseFeed -> requireVerifiedViewer), Home doesn't.
 */
export function postOnboardingDestination(user: LandingUser, next?: unknown): string {
  const explicit = safeOnboardingNext(next);
  if (explicit) return explicit;
  if (
    isNewAccountForMuseLanding(user) &&
    isAccountVerified({ emailVerified: user.emailVerified ?? null, phoneVerifiedAt: user.phoneVerifiedAt ?? null })
  ) {
    return NEW_ACCOUNT_LANDING;
  }
  return DEFAULT_ONBOARDED_LANDING;
}

/** The onboarding page again with an error code, keeping a safe `next` so it still wins after the retry. */
export function onboardingErrorPath(error: "invalid" | "underage" | "moderation", next?: unknown): string {
  const explicit = safeOnboardingNext(next);
  return `/onboarding?error=${error}${explicit ? `&next=${encodeURIComponent(explicit)}` : ""}`;
}
