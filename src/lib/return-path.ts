// The "return path": where someone was going when they were sent to sign in, sign up or onboard, carried through the
// whole journey so it wins over the default landing afterwards. Pure and client-safe; tested in return-path.test.ts.
// The cookie half (set / take) is src/lib/return-path-server.ts.
//
// Hops (each one re-validates; nothing is trusted because it came back from the browser):
//   protected page, signed out -> /sign-in?next=<path>    (getSessionUserOrRedirect, path from REQUEST_PATH_HEADER)
//   /sign-in, /sign-up         -> hidden `next` field      (every form on them: password, email link, Apple, sign-up)
//   the form's action          -> RETURN_PATH_COOKIE       (survives email / phone verification, the device check and
//                                                           the external email-link / Apple round trip)
//   email link / Apple         -> /sign-in/continue?next=  (redirectTo; also works when the link opens in another browser)
//   sign-in finished           -> the path, cookie cleared (takeReturnPath), else /home
//   path's page, profile incomplete -> /onboarding?next=<path> (getOnboardedUserOrRedirect)
//   completeOnboarding         -> the path (postOnboardingDestination)

import { safeInAppPath } from "@/lib/push-target";

/** Request header src/proxy.ts sets to the page's own path + query (any copy the client sent is dropped first). */
export const REQUEST_PATH_HEADER = "x-yk-request-path";

/** HttpOnly cookie that carries the return path across sign-up, verification and sign-in. */
export const RETURN_PATH_COOKIE = "yk-return-to";
/** Long enough to verify an email or phone and come back to sign in; short enough not to surprise anyone later. */
export const RETURN_PATH_MAX_AGE_SECONDS = 2 * 60 * 60;

/** Where every finished sign-in goes when there is no return path. */
export const DEFAULT_SIGNED_IN_LANDING = "/home";

// Never a destination: the sign-in / sign-up / verification / onboarding flow (it would loop), the default landing
// itself (`/home`, so the default rules still apply), and anything that must be a document load or isn't a page.
const NOT_A_DESTINATION = [
  "/home",
  "/onboarding",
  "/sign-in",
  "/sign-up",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/try",
  "/api",
  "/_next",
];

// The characters a page path here is made of (ids, slugs, usernames; anything else arrives percent-encoded).
const PATH_CHARS = /^\/[A-Za-z0-9\-._~/%@:+]*$/;

// Percent-encoded slash, backslash, dot, control characters or a double-encoded `%`: no real page here needs them, and
// they are the usual way to smuggle `//host` or `/\host` past a check that only looks at the decoded form.
const ENCODED_TRICK = /%(?:2f|5c|2e|25|0[0-9a-f]|1[0-9a-f]|7f)/i;

/**
 * A safe return path, or null. Always a same-origin relative path (safeInAppPath: one leading slash, no scheme, host,
 * `//`, backslash or control characters), with no encoded tricks, a pathname of only the characters a page path here
 * uses, and not part of the sign-in / onboarding flow or the default landing. Anything else is null, so following it
 * can never be an open redirect.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string" || ENCODED_TRICK.test(raw)) return null;
  // The path as sent: only page-path characters and no dot segments (the URL parser below would quietly encode or
  // resolve those away).
  const rawPathname = raw.split(/[?#]/, 1)[0];
  if (!PATH_CHARS.test(rawPathname)) return null;
  if (rawPathname.split("/").some((segment) => segment === "." || segment === "..")) return null;
  const path = safeInAppPath(raw);
  if (!path) return null;
  const pathname = path.split(/[?#]/, 1)[0];
  if (pathname === "/" || !PATH_CHARS.test(pathname) || pathname.includes("//")) return null;
  for (const prefix of NOT_A_DESTINATION) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return null;
  }
  return path;
}

/** `base` with `?next=<path>` (or `&next=`) when `next` is safe; `base` unchanged otherwise. */
export function withReturnPath(base: string, next: unknown): string {
  const safe = safeReturnPath(next);
  if (!safe) return base;
  return `${base}${base.includes("?") ? "&" : "?"}next=${encodeURIComponent(safe)}`;
}

/**
 * The path a page request was for, from REQUEST_PATH_HEADER, as a return path. The router's own `_rsc` parameter is
 * dropped. Null when missing or not safe (including `/home`, so the default landing keeps its default rules).
 */
export function returnPathFromRequestPath(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const safe = safeReturnPath(raw);
  if (!safe) return null;
  try {
    const url = new URL(safe, "https://in-app.invalid");
    url.searchParams.delete("_rsc");
    return safeReturnPath(`${url.pathname}${url.search}`);
  } catch {
    return null;
  }
}

/**
 * Where a finished sign-in goes: the safe return path (the query's first, then the cookie's), else Home. An unsafe
 * candidate is dropped entirely: it never becomes part of the answer, not even as a query parameter.
 */
export function signedInDestination(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const safe = safeReturnPath(candidate);
    if (safe) return safe;
  }
  return DEFAULT_SIGNED_IN_LANDING;
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * The tiny page /sign-in/continue answers with when its own address has a query string. Netlify's CDN appends the
 * request's query to a 3xx `Location` that has none of its own (checked 2026-12-04: `?next=//evil.example` came back
 * as `Location: /home?next=%2F%2Fevil.example`), and there is no switch to turn that off, so a request with a query is
 * answered with a 200 page that moves on by itself (meta refresh, no script: the CSP needs none) instead of a redirect.
 * `destination` must already be signedInDestination's answer (a safe same-origin path); it is escaped anyway.
 * The refresh delay is 0 on purpose: browsers treat a refresh of 1s or less as a redirect that replaces the current
 * history entry (measured in headless Chrome 2026-12-04: a 0s refresh left no entry, a 2s one added one; WebKit
 * locks the back list for <= 1s the same way), so this page doesn't stay in Back history. Keep it at 0.
 * It also cleans up a query this route never asked for: when the emailed link's own Auth.js callback redirects here
 * without a `next`, Netlify appends that callback's query (which carries the used token and the email address) to the
 * redirect, and a plain 3xx from here would have carried it on to /home.
 */
export function signInContinueDocument(destination: string): string {
  // A `'` would end the quoted URL inside the refresh value; a safe path never needs a raw one.
  const target = escapeHtmlAttribute(destination.replace(/'/g, "%27"));
  return (
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta name="robots" content="noindex">` +
    `<meta http-equiv="refresh" content="0; url='${target}'">` +
    `<title>YuKon3t</title></head>` +
    `<body><a href="${target}">Continue</a></body></html>`
  );
}
