import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { cookies, headers } from "next/headers";
import "./globals.css";
import { Nav } from "@/components/nav";
import { OVERLAY_ROOT_ID } from "@/lib/overlay-layers";
import { MotionProvider } from "@/components/motion-provider";
import { AppSplash } from "@/components/app-splash";
import { RegisterServiceWorker } from "@/components/register-sw";
import { StaleBuildReload } from "@/components/stale-build-reload";
import { OfflineBanner } from "@/components/offline-banner";
import { StaleUpdateBanner } from "@/components/stale-update-banner";
import { IncomingCallListener } from "@/components/incoming-call-listener";
import { GlobalCallFrame } from "@/components/global-call-frame";
import { SessionSwitchPrompt } from "@/components/session-switch-prompt";
import { CallBatteryPrompt } from "@/components/call-battery-prompt";
import { LevelCelebrationLayer } from "@/components/level-celebration";
import { CallSessionProvider } from "@/lib/call-session";
import { FcmTokenBridge } from "@/components/fcm-token-bridge";
import { PresenceHeartbeat } from "@/components/presence-heartbeat";
import { SessionKeepAlive } from "@/components/session-keep-alive";
import { PostOutboxTray } from "@/components/post-outbox-tray";
import { NativeUploadSessionGuard } from "@/components/native-upload-session-guard";
import { CapacitorBridge } from "@/components/capacitor-bridge";
import { InAppLinkGuard } from "@/components/in-app-link-guard";
import { ScreenshotGuard } from "@/components/screenshot-guard";
import { FeedVideoVolumeSync } from "@/components/feed-video-volume-sync";
import { ShareTargetGate } from "@/components/share-target-gate";
import { ReviewPromptGate } from "@/components/review-prompt-gate";
import { PushPermissionPrompt } from "@/components/push-permission-prompt";
import { AppUpdateGate } from "@/components/app-update-gate";
import { AnalyticsScripts, GtmNoScript } from "@/components/analytics-scripts";
import { PostHogProvider } from "@/components/posthog-provider";
import { TextScaleScript } from "@/components/text-scale-script";
import { auth } from "@/lib/auth";
import { GuestPreviewProvider } from "@/components/guest-preview";
import { guestFeedbackUrl } from "@/lib/guest-preview";
import { HideInIosApp } from "@/components/hide-in-ios-app";
import { isLikelyIosAppUserAgent } from "@/lib/ios-app";
import { THEME_COOKIE, parseTheme } from "@/lib/theme";
import { getDictionary, getLocale } from "@/lib/i18n/server";
import { ShellTextProvider, UiTextProvider } from "@/components/ui-text";
import { CommentToolsTextProvider } from "@/components/comment-tools-text";
import { StoryUploadTextProvider } from "@/components/story-upload-text";
import { CallsTextProvider } from "@/components/calls-text";
import { localeDirection } from "@/lib/i18n/locales";
import { ContentTranslationProvider } from "@/components/content-translation";
import { LinkCopyMenu } from "@/components/link-copy-menu";
import { isTranslationConfigured } from "@/lib/translation-server";
import { sessionAutoTranslate } from "@/lib/auth-guards";
import { accountEn } from "@/lib/i18n/en/account";
import { isChatBucketConfigured } from "@/lib/storage";
import { chatMediaPrivateMode, chatMediaPrivateScope } from "@/lib/chat-media-flag";

const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://yukon3t.com";
// The fallback for pages with no metadata of their own (every signed-in screen): the landing page's English wording.
// The public pages set their own, in the reader's language (src/lib/seo.ts).
const defaultTitle = accountEn.seo.landing.title;
const defaultDescription = accountEn.seo.landing.description;

// Self-hosted (next/font/local) instead of next/font/google — a Netlify
// production build started failing outright (`next/font`'s Google fetch:
// "TypeError: Cannot read properties of null (reading '1')" in
// next-font-loader) on 2026-09-23, well after this app had built fine for
// months, with no code change of ours involved: Google Fonts itself
// resolved fine from elsewhere, so this looks like Netlify's own build
// infrastructure having trouble reaching fonts.gstatic.com, not a real
// content/config problem. next/font/google fetches font files over the
// network at *build* time regardless of runtime caching, so any such
// network hiccup — Netlify's, Google's, or anything in between — fails the
// whole production build outright. Self-hosting removes that build-time
// network dependency entirely; the files themselves (see
// src/app/fonts/*.woff2, downloaded from the exact same Google Fonts URLs
// this app was already using) are unchanged from what was being served
// before, so nothing about the actual typography changes.
const geistSans = localFont({
  src: "./fonts/Geist-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-sans",
});

const geistMono = localFont({
  src: "./fonts/GeistMono-Variable.woff2",
  weight: "100 900",
  variable: "--font-geist-mono",
  // Only a few rare screens use the mono face (a verification code, an admin
  // confirm): not worth a <link rel=preload> on every page, competing with
  // the page's own first requests on a slow link. It still loads (swap) the
  // moment something on screen uses it.
  preload: false,
});

// Upright only: the one italic use (the landing page's headline) loads Fraunces Italic itself (src/app/page.tsx), so
// its 45KB file isn't preloaded on every route.
const fraunces = localFont({
  src: [{ path: "./fonts/Fraunces-Variable.woff2", weight: "500 700", style: "normal" }],
  variable: "--font-fraunces",
});

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: defaultTitle,
    // Pages that set their own title (via `title: "..."` in a page-level
    // metadata export) get "<page title> | YuKon3t" instead of replacing
    // the brand entirely — search results and browser tabs stay
    // identifiable as YuKon3t even from a deep link.
    template: "%s | YuKon3t",
  },
  description: defaultDescription,
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "YuKon3t",
  },
  // Falls back to Next's own default (no verification meta tag rendered)
  // until these are actually set — see .env.example.
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.BING_SITE_VERIFICATION
      ? { "msvalidate.01": process.env.BING_SITE_VERIFICATION }
      : undefined,
  },
  openGraph: {
    type: "website",
    url: appUrl,
    siteName: "YuKon3t",
    title: defaultTitle,
    description: defaultDescription,
    images: [{ url: "/icons/icon-512.png", width: 512, height: 512 }],
  },
  twitter: {
    card: "summary",
    title: defaultTitle,
    description: defaultDescription,
    images: ["/icons/icon-512.png"],
  },
  other: {
    // iOS Safari only honors the legacy vendor-prefixed tag for standalone
    // launch mode — Next's `appleWebApp.capable` only emits the newer
    // unprefixed `mobile-web-app-capable`, which Android/Chrome reads but
    // iOS ignores.
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  // Next.js only emits the framework's default `width=device-width,
  // initial-scale=1` viewport meta tag when this export is absent — once we
  // provide our own `viewport` object (for themeColor below), it replaces
  // the default wholesale rather than merging with it. Without these two
  // fields the page shipped with no viewport meta tag at all, so mobile
  // WebViews (confirmed on the Android/Capacitor build) fell back to a
  // desktop-width layout viewport and rendered the whole app zoomed out and
  // off-center, clipping content symmetrically at both edges once
  // globals.css's `overflow-x: hidden` kicked in.
  width: "device-width",
  initialScale: 1,
  // Without this, the browser/WebView's own native page-pinch-zoom stays
  // fully enabled everywhere, competing with (and on Android WebView,
  // often winning over) ZoomableImage's own JS-driven pinch handling for
  // the actual two-finger touch events — `touch-action: none` on that
  // component's own container isn't reliably enough on its own to suppress
  // *native pinch* specifically across WebView versions, only panning/
  // scroll. This is the standard fix for "my custom pinch gesture does
  // nothing": disable native page zoom globally (nothing in this app wants
  // the whole page to zoom) so touch events reach JS uncontested, and let
  // Lightbox's ZoomableImage be the only pinch-zoom surface.
  maximumScale: 1,
  userScalable: false,
  // Both native shells deliberately render edge-to-edge under the status
  // bar/notch (capacitor.config.ts's iOS contentInset: "never" — WKWebView's
  // own "automatic" inset handling fought with this same CSS-based approach
  // and was dropped for it, see that file's own comment — and Android's
  // StatusBar plugin default of overlaysWebView: true) rather than leaving a
  // hard gap above the page. Without `viewport-fit=cover` in the
  // meta tag, though, `env(safe-area-inset-*)` reports 0 everywhere — the
  // spec only populates it once the layout viewport is told it's allowed to
  // extend into the safe area — so nothing in the app could actually react
  // to the notch/status bar/home indicator. This is what makes those env()
  // values usable (see live-stream-room.tsx's top-anchored overlays for the
  // first real consumer).
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f2" },
    { media: "(prefers-color-scheme: dark)", color: "#14181a" },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();
  // A guest preview session (/try, src/lib/guest-preview.ts): read-only, so none of the member-only background parts
  // (calls, push registration, presence, share target, review prompt, translation) are mounted for it.
  const isGuest = Boolean(session?.user?.isGuest);
  const member = session?.user && !isGuest ? session.user : null;
  const iosApp = isLikelyIosAppUserAgent((await headers()).get("user-agent"));
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  // The page is in the reader's language (src/lib/i18n), right-to-left in Arabic: <html> carries lang/dir. A part that
  // is still English says so on its own wrapper (EnglishOnly in src/components/english-only.tsx): the route segments
  // that stay English, through their layouts. The call wording is only sent to a signed-in reader.
  // Translating what people write (src/lib/translation.ts): offered only when a provider is configured, and
  // automatic only for someone who turned it on in Settings.
  const translationAvailable = Boolean(member) && isTranslationConfigured();
  const [locale, dictionary, autoTranslate] = await Promise.all([
    getLocale(),
    getDictionary(),
    // The same per-request (React cache) User read the page's own guard uses, not a second query.
    translationAvailable ? sessionAutoTranslate() : false,
  ]);
  const footer = dictionary.shell.footer;

  return (
    <html
      lang={locale}
      dir={localeDirection(locale)}
      data-theme={theme === "system" ? undefined : theme}
      // TextScaleScript (first thing in <body>) sets an inline font-size on
      // this element before React hydrates, on iOS only — the server never
      // renders that style, so without this React would flag the attribute
      // as a hydration mismatch. Only this element's own attributes are
      // affected (it is not inherited), and the DOM value is kept.
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body
        // `isolate` gives body its own stacking context so the aurora
        // background's `position: fixed; z-index: -1` (globals.css) stacks
        // correctly above body's own background paint instead of escaping
        // to the root and rendering behind it — see the comment there.
        //
        // The reserved bottom padding has to grow by the same inset
        // nav.tsx's bottom tab bar now pads itself with (Galaxy Fold
        // edge-to-edge fix) — otherwise that bar's now-taller box covers a
        // bit more of the last on-screen content than this padding leaves
        // room for. max(env(...), var(--safe-area-inset-bottom)) — see
        // nav.tsx's own comment on why the plain env() alone isn't enough.
        //
        // --tab-bar-height (globals.css) rather than a literal 4rem: the tab
        // bar stops growing with the iOS text size setting (Dynamic Type)
        // while 4rem would not, so the literal reserved far more room than
        // the bar occupies at large text sizes. Same 64px at a 16px root.
        className={`min-h-full flex flex-col bg-background text-foreground isolate ${session?.user ? "pb-[calc(var(--tab-bar-height)_+_max(env(safe-area-inset-bottom),var(--safe-area-inset-bottom,0px)))] md:pb-0" : ""}`}
      >
        <GtmNoScript />
        {/* Before anything that paints: makes the root font size follow the
            iPhone's text size setting — see src/lib/text-scale.ts. */}
        <TextScaleScript />
        <AnalyticsScripts />
        <PostHogProvider userId={session?.user?.id} guest={isGuest} />
        <div className="aurora-bg" aria-hidden>
          <div className="aurora-blob" />
          <div className="aurora-blob" />
          <div className="aurora-blob" />
        </div>
        {/* reducedMotion="user" (not the default "never") makes every
            future motion/react animation in the app — the shared Sheet
            component, gesture-driven drags, anything else built on this
            library — automatically swap springs/slides for an instant or
            near-instant cross-fade under prefers-reduced-motion, with no
            per-component check needed. Wraps the whole app once here
            rather than each animated component wrapping itself, same
            reasoning as CallSessionProvider just inside it. MotionProvider
            also lazy-loads motion's animation code (see its comment). */}
        <MotionProvider>
          <UiTextProvider locale={locale} text={dictionary.ui}>
          <CommentToolsTextProvider locale={locale} text={dictionary.commentTools}>
          <ShellTextProvider locale={locale} text={dictionary.shell}>
          <CallsTextProvider locale={locale} text={session?.user ? dictionary.calls : undefined}>
          <StoryUploadTextProvider locale={locale} text={dictionary.storyUpload}>
          <CallSessionProvider>
          <ContentTranslationProvider available={translationAvailable} autoTranslate={autoTranslate}>
            <AppSplash />
            <CapacitorBridge userId={session?.user?.id ?? null} />
            {/* Native app only: a tapped link to a YuKon3t page stays in the app (src/lib/app-links.ts). */}
            <InAppLinkGuard />
            <RegisterServiceWorker />
            <StaleBuildReload />
            {/* "New version available. Tap to reload." while a stale-build reload is held back (stale-build-client.ts). */}
            <StaleUpdateBanner userId={member?.id ?? null} />
            <OfflineBanner />
            {/* App-wide: press-and-hold / context menu on a photo or link highlights it and offers "Copy photo" /
                "Copy link" (the picture itself / the link's real destination) instead of the native menu
                (src/lib/link-copy-menu.ts). */}
            <LinkCopyMenu labels={dictionary.feed.pressMenu} />
            <Nav session={session} theme={theme} />
            {/* Native app only; renders nothing in a browser. Not session-gated: an "Update required" applies signed out too. */}
            <AppUpdateGate userId={session?.user?.id ?? null} />
            {member && <IncomingCallListener currentUserId={member.id} />}
            {member && <GlobalCallFrame mediaBaseUrl={process.env.R2_PUBLIC_URL || null} userId={member.id} />}
            {/* "Do you want to end current session and answer?" (src/lib/session-switch.ts), above the ring and the call. */}
            {member && <SessionSwitchPrompt />}
            {/* One-time offer after a call to keep calls going in the background (Android only, once per install). */}
            {member && <CallBatteryPrompt />}
            {/* "You unlocked level N together": the two cooperative games' level celebration (src/lib/level-celebration.ts). */}
            {member && <LevelCelebrationLayer />}
            {member && <FcmTokenBridge />}
            {member && <PresenceHeartbeat />}
            {member && <SessionKeepAlive />}
            {/* Posts saved on the device and waiting to send (offline, or retrying): src/lib/post-outbox.ts. */}
            {member && <PostOutboxTray userId={member.id} />}
            {!member && <NativeUploadSessionGuard />}
            {member && <ScreenshotGuard />}
            {session?.user && <FeedVideoVolumeSync />}
            {member && (
              <ShareTargetGate
                userId={member.id}
                // Share-in never goes to a secret chat, so only "all" sends its chat files to the private bucket.
                privateChatMedia={chatMediaPrivateScope(chatMediaPrivateMode(), isChatBucketConfigured()) === "all"}
              />
            )}
            {member && <ReviewPromptGate />}
            {/* "Turn on notifications?" on Home (native app and browsers), and keeps this browser's Web Push
                subscription attached to the signed-in account (src/lib/push-permission.ts). */}
            {member && <PushPermissionPrompt userId={member.id} />}
            <GuestPreviewProvider isGuest={isGuest} feedbackUrl={guestFeedbackUrl()}>
              <main className="flex-1">{children}</main>
            </GuestPreviewProvider>
            {/* Signed-in mobile users already have a dedicated bottom tab bar
                (nav.tsx's `md:hidden` nav, reserved for via body's pb-16
                above) covering navigation — this marketing-site-style footer
                (FAQ/legal links) has no reason to also appear there. Confirmed
                live via a real user's screenshot: it was rendering between the
                message composer and that tab bar on an actual conversation
                screen, pure clutter competing for scarce phone-screen height.
                Signed-out visitors (landing/legal/FAQ pages) and desktop still
                get it — hidden only for the case that's actually a problem. */}
            <footer
              className={`border-t border-line py-8 text-center text-sm text-foreground-soft ${session?.user ? "hidden md:block" : ""}`}
            >
              <div className="mx-auto flex max-w-5xl flex-wrap justify-center gap-4 px-4">
                <a href="/faq" className="hover:text-accent">
                  {footer.faq}
                </a>
                <a href="/legal/guidelines" className="hover:text-accent">
                  {footer.guidelines}
                </a>
                <a href="/legal/privacy" className="hover:text-accent">
                  {footer.privacy}
                </a>
                <a href="/legal/terms" className="hover:text-accent">
                  {footer.terms}
                </a>
                <a href="/legal/disclaimer" className="hover:text-accent">
                  {footer.disclaimer}
                </a>
                {/* Ad booking is a web/Stripe business purchase — not surfaced inside the iOS app (see HideInIosApp). */}
                <HideInIosApp hiddenOnServer={iosApp}>
                  <a href="/advertise" className="hover:text-accent">
                    {footer.advertise}
                  </a>
                </HideInIosApp>
              </div>
              <p className="mt-3">
                © {new Date().getFullYear()} YuKon3t ·{" "}
                {/* Brand names, deliberately untranslated (same as "YuKon3t" here). Plain link (no nofollow)
                    to the parent company's site: it is a real, verified relationship. */}
                <a
                  href="https://motiffcoreholdings.com"
                  target="_blank"
                  rel="noopener"
                  className="hover:text-accent"
                >
                  Motiff Core Holdings
                </a>
              </p>
            </footer>
          </ContentTranslationProvider>
          </CallSessionProvider>
          </StoryUploadTextProvider>
          </CallsTextProvider>
          </ShellTextProvider>
          </CommentToolsTextProvider>
          </UiTextProvider>
        </MotionProvider>
        {/* The one root host every overlay (sheets, pickers, viewers, the call UI, toasts) is portaled into
            (src/components/overlay-root.tsx): last in <body>, unstyled, so an overlay's z-index from the layer scale
            (src/lib/overlay-layers.ts) is compared in body's stacking context only, never trapped in a transformed,
            scrolling or stacking-context ancestor of whatever opened it. */}
        <div id={OVERLAY_ROOT_ID} />
      </body>
    </html>
  );
}
