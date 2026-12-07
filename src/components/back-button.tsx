"use client";

import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useShellText } from "@/components/ui-text";
import { localeDirection } from "@/lib/i18n/locales";
import { decideBackControl } from "@/lib/back-navigation";
import { currentNavDepth } from "@/lib/nav-depth";

const CLASS_NAME = "mb-4 flex items-center gap-1 rounded-lg p-1.5 text-sm text-foreground-soft hover:bg-line";

/**
 * The in-app Back control, one rule everywhere (src/lib/back-navigation.ts): back through this tab's in-app history
 * when there is an in-app page behind this one (src/lib/nav-depth.ts), so Back always returns to the page the person
 * actually came from, step by step until a footer tab; otherwise (a deep link, a push tap or link that landed with
 * nothing behind it) a REPLACE to `fallbackHref`, this page's parent, so the next Back steps up again instead of
 * bouncing between the two pages. There is no "always go to this fixed page" mode any more: it pushed a new entry,
 * so the phone's own Back then returned to the page that was just left.
 */
export function BackButton({
  fallbackHref = "/home",
  label,
}: {
  fallbackHref?: string;
  /** Left out, it is "Back" in the reader's language, on a screen that is still English too (hence its own `lang` and `dir`). */
  label?: string;
}) {
  const router = useRouter();
  const { locale, t } = useShellText();
  const lang = label === undefined ? locale : undefined;
  const dir = lang ? localeDirection(lang) : undefined;
  const text = label ?? t.common.back;

  return (
    <button
      type="button"
      onClick={() => {
        const decision = decideBackControl({ inAppDepth: currentNavDepth(), fallbackHref });
        if (decision.kind === "history") router.back();
        else router.replace(decision.path);
      }}
      lang={lang}
      dir={dir}
      className={CLASS_NAME}
    >
      <ArrowLeft size={18} className="rtl:-scale-x-100" />
      {text}
    </button>
  );
}
