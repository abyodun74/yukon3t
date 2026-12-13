import { AsyncLocalStorage } from "node:async_hooks";
import { NextResponse, type NextRequest } from "next/server";
import { Redis } from "@upstash/redis";
import { sessionSecret } from "@/lib/auth-cookie";
import { reportForbiddenRequest } from "@/lib/forbidden-request-report";
import { isSameOriginUploadRequest } from "@/lib/upload-route-guard";
import {
  BG_ROUTE_SCOPES,
  BG_TOKEN_MAX_AGE_SECONDS,
  scopeAllows,
  uploadKindAllowed,
  verifyBackgroundToken,
  type BgClaims,
} from "@/lib/background-upload-token";
import { parseClientRequestId } from "@/lib/client-request-id";
import { captureError } from "@/lib/error-tracking";

// The ONE place a native background uploader's bearer token (background-upload-token.ts) is checked for the upload and
// create routes. Everything after it is the unchanged cookie path: the route's server action runs with the token's
// claims in an AsyncLocalStorage, and the shared session guard (auth-guards.ts resolveSessionUser) and getDeviceId read
// them from there, so the member guard, verification gate, per-user rate limits, moderation, idempotency and the
// new-device step-up all apply exactly as for a cookie. No other code decides who a bearer request is.
//
// Rules enforced for a bearer request (each has a test in background-bearer.test.ts):
//   - a signature and expiry that check out (anything else: 401, and never a fall-back to the cookie);
//   - the route is one of the scoped routes, and the token's kinds cover it (403);
//   - upload kinds are limited to the token's create kinds; a create body's clientRequestId must be one of the token's;
//   - the user still exists, is ACTIVE (not banned / suspended / deleted) and is no guest (auth-guards.ts);
//   - the token was issued after the user's last sessionInvalidatedAt (password change / reset, the "sign out
//     everywhere" paths) and after the last sign-out on any device (Redis, below);
//   - the same-origin / custom-header CSRF guard is skipped ONLY when a valid bearer is present: a bearer is sent by
//     code that holds it, never attached by the browser, so a cross-site page cannot forge one.
// The raw token is never logged. The token is an authenticated, encrypted JWE: a forged or edited one fails to decode, so
// there is no secret comparison to time. Replaying one inside its validity is fine: every create is idempotent on
// clientRequestId and the token cannot name any other request.

const NO_STORE = { "Cache-Control": "no-store" };

export type RouteAuth =
  | { mode: "cookie" }
  | { mode: "bearer"; claims: BgClaims }
  | { mode: "refused"; response: NextResponse };

const store = new AsyncLocalStorage<BgClaims>();

/** The bearer claims of the request being served, or undefined (a cookie request, or no request at all). */
export function getBackgroundBearer(): BgClaims | undefined {
  return store.getStore();
}

export function runWithBackgroundBearer<T>(claims: BgClaims | null, fn: () => Promise<T>): Promise<T> {
  return claims ? store.run(claims, fn) : fn();
}

/** The token from an `Authorization: Bearer ...` header; null when there is no such header. */
export function bearerTokenFrom(headers: { get(name: string): string | null }): string | null {
  const value = headers.get("authorization");
  if (!value) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(value);
  return match ? match[1] : null;
}

function refuse(status: 401 | 403, error: "unauthorized" | "forbidden"): RouteAuth {
  return { mode: "refused", response: NextResponse.json({ error }, { status, headers: NO_STORE }) };
}

/**
 * Decides how a POST to one of the upload / create routes is authenticated. `tag` is the route's own tag
 * (BG_ROUTE_SCOPES). A cookie request must pass the same-origin guard; a bearer request must carry a good token that
 * covers the route.
 */
export async function authorizeUploadRoute(request: NextRequest, tag: string): Promise<RouteAuth> {
  const token = bearerTokenFrom(request.headers);
  if (token === null) {
    if (!isSameOriginUploadRequest(request.headers)) {
      reportForbiddenRequest(tag, request.headers);
      return { mode: "refused", response: NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE }) };
    }
    return { mode: "cookie" };
  }
  const claims = await verifyBackgroundToken(token, sessionSecret());
  if (!claims) return refuse(401, "unauthorized");
  const scope = BG_ROUTE_SCOPES[tag];
  if (!scope || !scopeAllows(claims, scope)) return refuse(403, "forbidden");
  return { mode: "bearer", claims };
}

/** A create body's clientRequestId must be one the token was minted for. Cookie requests are not restricted. */
export function bearerAllowsRequestId(auth: RouteAuth, formData: FormData): boolean {
  if (auth.mode !== "bearer") return true;
  const id = parseClientRequestId(formData.get("clientRequestId"));
  return id !== null && auth.claims.requestIds.includes(id);
}

/** Upload kinds in a presign / multipart-start body must be ones the token's create kinds use. */
export function bearerAllowsUploadKinds(auth: RouteAuth, kinds: readonly unknown[]): boolean {
  if (auth.mode !== "bearer") return true;
  return kinds.length > 0 && kinds.every((k) => typeof k === "string" && uploadKindAllowed(auth.claims, k));
}

export function forbiddenResponse(): NextResponse {
  return NextResponse.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
}

// --- Sign-out revocation -------------------------------------------------------------------------------------------
// Sessions are stateless JWTs and a plain sign-out changes nothing in the database, so a token minted before it would
// otherwise stay good until it expires. Signing out writes "now" to Redis (the same Upstash the rate limiters use) and a
// bearer issued before that moment is refused. Password change / reset, deactivation and a suspension / ban also set
// User.sessionInvalidatedAt (auth-guards.ts), which is a DATABASE check and does not depend on Redis. Without Redis a plain
// sign-out is only enforced on the device (the web layer cancels the native jobs and deletes the file copies): the
// residual window is the token's lifetime (36 h, 12 h for reserved ones) and only for requests the token already names.
// That fail-open case is reported to Sentry (at most once an hour per instance) so it is never silent.

const REVOKE_KEY = (userId: string) => `bgrevoke:${userId}`;
const REVOKE_TTL_SECONDS = BG_TOKEN_MAX_AGE_SECONDS + 3600;

let lastRedisReport = 0;
function reportRedisProblem(what: string, err?: unknown): void {
  const now = Date.now();
  if (now - lastRedisReport < 60 * 60 * 1000) return;
  lastRedisReport = now;
  void captureError(err ?? new Error(`upload revocation store unavailable: ${what}`), { area: "upload-revocation", what });
}

let redisClient: Redis | null | undefined;
function revocationRedis(): Redis | null {
  if (redisClient === undefined) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    redisClient = url && token ? new Redis({ url, token }) : null;
    if (!redisClient) reportRedisProblem("redis env missing");
  }
  return redisClient;
}

/** Ends every outstanding background token of this user (sign-out). Never throws. */
export async function revokeBackgroundTokens(userId: string): Promise<void> {
  try {
    await revocationRedis()?.set(REVOKE_KEY(userId), Date.now(), { ex: REVOKE_TTL_SECONDS });
  } catch (err) {
    // Best effort: see the note above.
    reportRedisProblem("revoke failed", err);
  }
}

/** Whether the user signed out after this token was issued. Fails open (an unreachable Redis must not stop posting). */
export async function isBackgroundTokenSignedOut(claims: Pick<BgClaims, "userId" | "issuedAt">): Promise<boolean> {
  try {
    const at = await revocationRedis()?.get<number>(REVOKE_KEY(claims.userId));
    return typeof at === "number" && claims.issuedAt * 1000 < at;
  } catch (err) {
    reportRedisProblem("check failed", err);
    return false;
  }
}
