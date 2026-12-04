import { encode, decode } from "next-auth/jwt";
import { cookies, headers } from "next/headers";
import {
  REQUEST_PATH_HEADER,
  RETURN_PATH_COOKIE,
  RETURN_PATH_MAX_AGE_SECONDS,
  returnPathFromRequestPath,
  safeReturnPath,
} from "@/lib/return-path";

// The cookie half of the return path (rules and hops: src/lib/return-path.ts). The cookie is encrypted and signed
// with AUTH_SECRET under its own salt (the same Auth.js token format as the pending-verification cookie), expires
// after RETURN_PATH_MAX_AGE_SECONDS both in the browser and inside the token, is HttpOnly + SameSite=Lax, and its
// path is validated again on every read. Setting or deleting it only works in a Server Action or route handler.

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.AUTH_URL?.startsWith("https://") ?? true,
    sameSite: "lax" as const,
    path: "/",
    maxAge: RETURN_PATH_MAX_AGE_SECONDS,
  };
}

/** Remembers `raw` as the return path when it is safe; anything else leaves the cookie as it is. Never throws. */
export async function rememberReturnPath(raw: unknown): Promise<void> {
  const path = safeReturnPath(raw);
  if (!path) return;
  try {
    const token = await encode({
      token: { path },
      secret: process.env.AUTH_SECRET!,
      salt: RETURN_PATH_COOKIE,
      maxAge: RETURN_PATH_MAX_AGE_SECONDS,
    });
    (await cookies()).set(RETURN_PATH_COOKIE, token, cookieOptions());
  } catch (err) {
    console.error("[return-path] could not remember the return path", err);
  }
}

/** The remembered return path, re-validated, or null (missing, expired, tampered or unsafe). Leaves the cookie. */
export async function readReturnPath(): Promise<string | null> {
  try {
    const token = (await cookies()).get(RETURN_PATH_COOKIE)?.value;
    if (!token) return null;
    const payload = await decode({ token, secret: process.env.AUTH_SECRET!, salt: RETURN_PATH_COOKIE });
    return safeReturnPath(payload?.path);
  } catch {
    return null;
  }
}

/** Reads the remembered return path and clears the cookie (used once, by whatever finishes the sign-in). */
export async function takeReturnPath(): Promise<string | null> {
  const path = await readReturnPath();
  try {
    const store = await cookies();
    if (store.get(RETURN_PATH_COOKIE)) store.delete(RETURN_PATH_COOKIE);
  } catch {
    // Not in an action / route handler: nothing to clear from here.
  }
  return path;
}

/** The path the current page request was for (src/proxy.ts sets the header), as a safe return path, or null. */
export async function currentRequestReturnPath(): Promise<string | null> {
  try {
    return returnPathFromRequestPath((await headers()).get(REQUEST_PATH_HEADER));
  } catch {
    return null;
  }
}
