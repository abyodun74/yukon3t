import { redirect } from "next/navigation";
import { isAccountVerified } from "@/lib/account-verification";
import { getOnboardedUserOrRedirect } from "@/lib/page-guards";
import { getMuseFeed } from "@/app/actions/muse";
import { MuseFeed } from "@/components/muse-feed";
import { FeedOrderToggle } from "@/components/feed-order-toggle";
import { getFeedOrder } from "@/lib/feed-order-server";

export default async function MusePage() {
  const me = await getOnboardedUserOrRedirect();
  // getMuseFeed refuses an account that hasn't verified its email or phone (requireVerifiedViewer), which would take
  // the whole page down. Password sign-in never lets such an account in, but a Google/Apple sign-up can arrive with
  // neither, so it goes Home (which shows it what it can) instead of the error page. New accounts like that are never
  // sent here after onboarding either (postOnboardingDestination, src/lib/post-onboarding-landing.ts).
  if (!isAccountVerified(me)) redirect("/home");
  // getMuseFeed reads the same switch for its first page: a fresh mix every 15 minutes, or newest first (Latest).
  const [{ items, nextCursor }, order] = await Promise.all([getMuseFeed(), getFeedOrder()]);

  return (
    <MuseFeed
      // A new order is a new list from the top. The rotation bucket is never part of this key: a new mix only comes
      // with a fresh load, never mid-scroll.
      key={order}
      initialItems={items}
      initialCursor={nextCursor}
      currentUserId={me.id}
      headerAccessory={<FeedOrderToggle order={order} surface="muse" />}
    />
  );
}
