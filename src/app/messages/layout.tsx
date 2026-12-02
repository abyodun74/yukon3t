import { MessagesTextProvider } from "@/components/messages-text";
import { GiftsTextProvider } from "@/components/gifts-text";
import { LostInTranslationTextProvider } from "@/components/lost-in-translation-text";
import { getDictionary, getLocale } from "@/lib/i18n/server";

// Where the wording of the client components under /messages comes from.
export default async function MessagesLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = await getDictionary();

  return (
    <MessagesTextProvider locale={locale} text={t.messages}>
      <GiftsTextProvider locale={locale} text={t.gifts}>
        <LostInTranslationTextProvider locale={locale} text={t.lostInTranslation}>
          {children}
        </LostInTranslationTextProvider>
      </GiftsTextProvider>
    </MessagesTextProvider>
  );
}
