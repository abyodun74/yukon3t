import { CirclesTextProvider } from "@/components/circles-text";
import { ChallengesTextProvider } from "@/components/challenges-text";
import { CircleQuestTextProvider } from "@/components/circle-quest-text";
import { CircleShareTextProvider } from "@/components/circle-share-text";
import { FeedLayout } from "@/components/feed-layout";
import { getDictionary, getLocale } from "@/lib/i18n/server";

// A Circle's page shows posts and the composer (the feed's wording) and its own controls (the Circles').
export default async function Layout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = await getDictionary();
  return (
    <FeedLayout>
      <CirclesTextProvider locale={locale} text={t.circles}>
        <ChallengesTextProvider locale={locale} text={t.challenges}>
          <CircleQuestTextProvider locale={locale} text={t.circleQuest}>
            <CircleShareTextProvider locale={locale} text={t.circleShare}>
              {children}
            </CircleShareTextProvider>
          </CircleQuestTextProvider>
        </ChallengesTextProvider>
      </CirclesTextProvider>
    </FeedLayout>
  );
}
