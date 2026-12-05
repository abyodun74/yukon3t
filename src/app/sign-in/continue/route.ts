import { redirect } from "next/navigation";
import { signedInDestination, signInContinueDocument } from "@/lib/return-path";
import { takeReturnPath } from "@/lib/return-path-server";

// Where the emailed sign-in link and Sign in with Apple land once Auth.js has set the session (their `redirectTo`,
// src/app/sign-in/page.tsx and actions/apple-auth.ts): the return path from this address's `?next=` (the link may open
// in another browser, which has no cookie), else the one remembered in the signed cookie, else Home. The cookie is
// cleared either way, and both are validated again (src/lib/return-path.ts), so this can only ever send the visitor to
// a safe same-origin path. An unsafe `next` is dropped entirely, never passed along.
//
// A request with a query string is answered with a 200 page that moves on by itself (signInContinueDocument), not a
// redirect: Netlify's CDN appends the request's query to any 3xx Location without one of its own, which echoed an
// unsafe `?next=//evil.example` onto `/home`. Without a query there is nothing to echo, so a plain redirect is used.
// Nothing here signs anyone in: without a session the destination page's own guard sends the visitor back to /sign-in.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get("next");
  const fromCookie = await takeReturnPath();
  const destination = signedInDestination(fromQuery, fromCookie);
  if (!url.search) redirect(destination);
  return new Response(signInContinueDocument(destination), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      // The `next` in this address never travels on as a Referer.
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
    },
  });
}
