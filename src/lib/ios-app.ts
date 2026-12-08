/**
 * Best-effort server-side guess that a request comes from the native iOS app
 * (the Capacitor WKWebView shell — see capacitor.config.ts). An embedded
 * WKWebView reports an iPhone/iPad user agent but, unlike Safari and every
 * other iOS browser, has no "Safari/" token. Used only to avoid painting
 * something the client-side check (Capacitor.getPlatform() === "ios",
 * components/hide-in-ios-app.tsx) is about to remove — the client check is the
 * authority, and other iOS in-app browsers matching this too is harmless.
 */
export function isLikelyIosAppUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /iPhone|iPad|iPod/.test(userAgent) && !/Safari\//.test(userAgent);
}

/**
 * True for any iOS device — the native app's WKWebView, mobile Safari, or
 * any other iOS browser (they all report an iPhone/iPad/iPod user agent
 * regardless of rendering engine). Unlike isLikelyIosAppUserAgent above,
 * this deliberately does NOT try to exclude Safari — used for content that
 * should show anywhere on iOS (e.g. "Sign in with Apple"), not just inside
 * the native app specifically. Purely UA-based and fully server-derivable —
 * no client-side recheck needed the way HideInIosApp does for the
 * native-vs-web distinction this function doesn't care about.
 */
export function isIosUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /iPhone|iPad|iPod/.test(userAgent);
}

/**
 * Best-effort server-side guess that a request comes from the native Android app (the Capacitor Android System WebView
 * shell). An Android WebView reports "; wv)" in its user agent; Chrome and other browsers never do. Like
 * isLikelyIosAppUserAgent this is only a hint (the client-side Capacitor check is the authority), but the coin store also
 * uses it as a best-effort server refusal.
 */
export function isLikelyAndroidAppUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /Android/.test(userAgent) && /;\s*wv\)/.test(userAgent);
}

/** Either native shell (iOS WKWebView or Android WebView), by user agent. See the two functions above. */
export function isLikelyNativeAppUserAgent(userAgent: string | null | undefined): boolean {
  return isLikelyIosAppUserAgent(userAgent) || isLikelyAndroidAppUserAgent(userAgent);
}
