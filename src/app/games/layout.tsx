import { GamesTextProvider } from "@/components/games/games-text";
import { getDictionary, getLocale } from "@/lib/i18n/server";

// The Games hub's wording (the `games` area only; puzzle data never travels in a dictionary).
export default async function Layout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const t = await getDictionary();
  return (
    <GamesTextProvider locale={locale} text={t.games}>
      {children}
    </GamesTextProvider>
  );
}
