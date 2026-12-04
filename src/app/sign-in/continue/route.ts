import { redirect } from "next/navigation";
import { signedInDestination } from "@/lib/return-path";
import { takeReturnPath } from "@/lib/return-path-server";

// Where the emailed sign-in link and Sign in with Apple land once Auth.js has set the session (their `redirectTo`,
// src/app/sign-in/page.tsx and actions/apple-auth.ts): the return path from this address's `?next=` (the link may open
// in another browser, which has no cookie), else the one remembered in the signed cookie, else Home. The cookie is
// cleared either way, and both are validated again (src/lib/return-path.ts), so this can only ever redirect to a safe
// same-origin path. Nothing here signs anyone in: without a session the destination page's own guard sends the
// visitor back to /sign-in.
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const fromQuery = new URL(request.url).searchParams.get("next");
  const fromCookie = await takeReturnPath();
  redirect(signedInDestination(fromQuery, fromCookie));
}
